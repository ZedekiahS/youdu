import { remainingServings, updateWorkoutPlan, workoutPlanConflict } from "./workflows.js";
import { portionTolerance } from "./batch-portions.js";
import { localDate } from "./day-clock.js";
import { validDate } from "./validate-profile.js";

export const recordKinds = {
  batchAdjustments: "送出或丢弃",
  indicators: "报告指标",
  pendingMeals: "待核对饮食",
  meals: "饮食",
  workouts: "活动",
  weights: "体重",
  measurements: "围度",
  customFoods: "自建食品",
  plans: "计划",
};
export function invalidateMeals(state, ...dates) {
  state.completeness ||= {};
  for (const date of dates)
    if (date && state.completeness[date] === "complete") state.completeness[date] = "review";
}
export function addMeal(state, meal, ownerId = state.profileId) {
  const target = ownerId === state.profileId ? state : state.otherProfiles?.[ownerId];
  if (!target) throw Error("档案已不存在");
  if (target.meals.some((m) => m.id === meal.id)) return false;
  checkPlacement(state, "meals", meal, undefined, target);
  target.meals.push(meal);
  invalidateMeals(target, meal.date);
  // Keep adding to the same meal; only the pending entry it completed is done.
  delete state.recordContext?.pendingId;
  return true;
}
const copyRecord = (r) => {
  const copy = structuredClone(r);
  delete copy.corrections;
  return copy;
};
const hasOtherExecution = (state, planId, excludeId) =>
  state.activeWorkout?.planId === planId ||
  state.workouts.some((w) => w.id !== excludeId && w.planId === planId);
export function workoutRestoreConflict(state, entry) {
  const { kind, record } = entry;
  if (kind !== "workouts" || !record.planId) return "";
  const plan = state.plans.find((p) => p.id === record.planId);
  // A timed workout keeps the date and revision it started with, even if
  // deletion happened after a reschedule. A manually logged walk can be late.
  const conflict = workoutPlanConflict(
    plan,
    record.prescription ? record.date : entry.planDate || record.date,
    record.planRevision ?? entry.planRevision,
  );
  if (conflict) return conflict;
  if (hasOtherExecution(state, plan.id, record.id)) return "原安排已有另一次训练";
  return "";
}
function checkPlacement(state, kind, record, excludeId, profile = state) {
  if (!recordKinds[kind]) throw Error("不支持的记录类型");
  if (
    kind === "indicators" &&
    typeof record !== "undefined" &&
    !record.unlinkedReportId &&
    !state.reports.some((r) => r.id === record.reportId)
  )
    throw Error("对应报告已删除，无法恢复指标");
  if ((kind === "meals" || kind === "batchAdjustments") && record.batchId) {
    const batch =
      profile.batches.find((b) => b.id === record.batchId) ||
      state.batches.find((b) => b.id === record.batchId);
    const available = remainingServings(state, record.batchId, excludeId);
    if (
      !batch ||
      !available ||
      !Number.isFinite(record.batchPortions) ||
      record.batchPortions <= 0 ||
      record.date < batch.date ||
      record.batchPortions > available + (batch.cookedGrams ? portionTolerance(batch) : 0)
    )
      throw Error("本次制作的可记录份量不足或日期不符，请先核对其他摄入记录");
  }
  if (kind === "weights" && state.weights.some((r) => r.id !== excludeId && r.date === record.date))
    throw Error("该日期已有体重，请先核对现有记录，不会覆盖它");
  if (kind === "workouts" && record.planId && hasOtherExecution(state, record.planId, excludeId))
    throw Error("关联安排已有另一次训练，请先核对，不会覆盖进度");
}
export function adjustBatch(state, { id, batchId, date, kind, batchPortions }) {
  if (!["送出", "丢弃"].includes(kind) || !validDate(date) || date > localDate())
    throw Error("请核对日期和用途");
  if (state.batchAdjustments.some((m) => m.id === id)) return false;
  const b = state.batches.find((b) => b.id === batchId);
  if (
    !b ||
    (!b.cookedGrams && Math.abs(batchPortions * 100 - Math.round(batchPortions * 100)) > 1e-7)
  )
    throw Error("请核对制作记录与份数");
  const r = {
    id,
    batchId,
    date,
    kind,
    batchPortions,
    ownerId: state.profileId,
    createdAt: new Date().toISOString(),
  };
  checkPlacement(state, "batchAdjustments", r);
  state.batchAdjustments.push(r);
  return true;
}
function updatePlan(state, record) {
  if (record.planId)
    updateWorkoutPlan(
      state,
      state.plans.find((p) => p.id === record.planId),
    );
}
// Each device can finish a plan once while offline. A decision is valid only
// for the same versions of the records the person reviewed.
export function workoutDuplicates(state) {
  const byPlan = new Map();
  for (const w of state.workouts) {
    if (!w.planId) continue;
    if (!byPlan.has(w.planId)) byPlan.set(w.planId, []);
    byPlan.get(w.planId).push(w);
  }
  return [...byPlan.entries()]
    .filter(([, rows]) => rows.length > 1)
    .map(([planId, records]) => ({
      planId,
      records,
      key: JSON.stringify([
        planId,
        records.map((w) => [w.id, w.syncAt, w.updatedAt, w.duration, w.sets, w.date]),
      ]),
    }));
}
export function resolveWorkoutDuplicates(state, group, choice, now = new Date().toISOString()) {
  const current = workoutDuplicates(state).find((c) => c.key === group.key);
  const keep =
    choice === "all"
      ? current?.records[0]
      : current?.records.find((w) => "keep:" + w.id === choice);
  if (!keep) throw Error("训练记录有变化，请重新核对");
  for (const w of current.records) {
    if (w === keep) continue;
    if (choice === "all") {
      w.planId = null;
      w.syncAt = now;
    } else removeRecord(state, "workouts", w.id, now);
  }
  updatePlan(state, keep);
  const plan = state.plans.find((p) => p.id === keep.planId);
  if (plan) plan.syncAt = now;
}
export function removeRecord(state, kind, id, now = new Date().toISOString()) {
  if (!recordKinds[kind]) throw Error("不支持的记录类型");
  const index = state[kind].findIndex((r) => r.id === id);
  if (index < 0) return;
  const record = state[kind][index];
  state.deletedRecords ||= [];
  const entry = { kind, record: structuredClone(record), deletedAt: now };
  if (kind === "workouts" && record.planId) {
    const plan = state.plans.find((p) => p.id === record.planId);
    if (plan) {
      entry.planDate = plan.date;
      entry.planRevision = plan.revision || 0;
    }
  }
  state.deletedRecords.push(entry);
  state[kind].splice(index, 1);
  if (kind === "workouts") updatePlan(state, record);
  if (kind === "meals" || kind === "pendingMeals") invalidateMeals(state, record.date);
}
export function restoreRecord(state, kind, id, { detachPlan = false } = {}) {
  const index = (state.deletedRecords || []).findIndex(
    (d) => d.kind === kind && d.record.id === id,
  );
  if (index < 0) return;
  const entry = state.deletedRecords[index],
    record = structuredClone(entry.record);
  if (state[kind].some((r) => r.id === id)) throw Error("这条记录已存在，不重复恢复");
  if (
    (entry.duplicateOf && state[kind].some((r) => r.id === entry.duplicateOf)) ||
    (kind === "workouts" &&
      state.workouts.some(
        (w) => (w.recoveredSession || w.id) === (record.recoveredSession || record.id),
      )) ||
    (kind === "meals" &&
      record.pendingOriginal?.id &&
      state.meals.some((m) => m.pendingOriginal?.id === record.pendingOriginal.id))
  )
    throw Error("同一次记录已经计入，请先核对或删除当前版本，不重复恢复");
  if (detachPlan && kind === "workouts") record.planId = null;
  else {
    const conflict = workoutRestoreConflict(state, entry);
    if (conflict) throw Error(conflict + "，请仅恢复活动记录");
  }
  checkPlacement(state, kind, record);
  state[kind].push(record);
  state[kind].sort((a, b) => a.date.localeCompare(b.date));
  state.deletedRecords.splice(index, 1);
  if (kind === "meals" || kind === "pendingMeals") invalidateMeals(state, record.date);
  if (kind === "workouts") updatePlan(state, record);
}
export function reviseRecord(state, kind, id, patch, now = new Date().toISOString()) {
  const record = state[kind].find((r) => r.id === id);
  if (!record) throw Error("这条记录已不存在，请重新打开");
  const next = { ...record, ...structuredClone(patch), id: record.id };
  checkPlacement(state, kind, next, id);
  const corrections = [
    ...(record.corrections || []),
    { before: copyRecord(record), changedAt: now },
  ];
  if (kind === "meals") invalidateMeals(state, record.date, next.date);
  Object.assign(record, next, { corrections, updatedAt: now });
  if (kind === "workouts") updatePlan(state, record);
  state[kind].sort((a, b) => a.date.localeCompare(b.date));
}
export function undoRecordCorrection(state, kind, id) {
  const index = state[kind].findIndex((r) => r.id === id),
    record = state[kind][index],
    last = record?.corrections?.at(-1);
  if (!last) return;
  const before = structuredClone(last.before);
  // Undo the correction, not a later decision to detach a changed plan.
  if (kind === "workouts" && !record.planId && before.planId) {
    before.planId = null;
    if (record.formerPlanId) before.formerPlanId = record.formerPlanId;
  }
  checkPlacement(state, kind, before, id);
  if (kind === "meals") invalidateMeals(state, record.date, last.before.date);
  state[kind][index] = {
    ...before,
    corrections: record.corrections.slice(0, -1),
  };
  if (kind === "workouts") updatePlan(state, state[kind][index]);
  state[kind].sort((a, b) => a.date.localeCompare(b.date));
}
