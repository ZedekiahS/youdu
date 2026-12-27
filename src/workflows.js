import { localDate } from "./day-clock.js";
import { sessionElapsed } from "./follow-clock.js";
import { batchReservations, PORTION_TOLERANCE, portionTotal } from "./batch-portions.js";
// Shared prototype workflow rules. No model calls or background health decisions.
export const trainingFor = (minutes) => ({
  minutes,
  moves: (minutes <= 10 ? ["chair", "wall"] : ["chair", "wall", "calf"]).map((exerciseId) => ({
    exerciseId,
    sets: minutes <= 10 ? 1 : minutes >= 30 ? 3 : 2,
    reps: 5,
  })),
});
export const isStructuredPlan = (plan) =>
  !!plan?.training || plan?.templateId === "home-basic" || plan?.id === "demo-workout";
export const planTraining = (plan) =>
  structuredClone(plan.training || trainingFor(plan.minutes || 20));
export const trainingSummary = (training) =>
  `${training.minutes ? training.minutes + " 分钟" : "未设定预留时长"} · ${training.moves.length} 个动作 · ${training.moves.reduce((n, m) => n + m.sets, 0)} 组`;
const stamp = (plan) =>
  JSON.stringify({
    minutes: plan.minutes,
    training: planTraining(plan),
    revision: plan.revision || 0,
  });

export function parseTrainingCommand(text) {
  const input = text
    .normalize("NFKC")
    .trim()
    .replace(/[。.!！]$/u, "")
    .trim();
  if (/^(?:今天不舒服[，,]\s*)?暂停调整$/u.test(input))
    return { pauseReason: "你已要求暂停调整，请在助手中结束暂停后再调整训练。" };
  const match =
    /^(?:今天)?(?:想练|想训练|只有|把训练改为|训练改为|训练)\s*(10|20|30|十|二十|三十)\s*分钟(?:训练)?$/u.exec(
      input,
    );
  if (!match) return null;
  return { minutes: { 十: 10, 二十: 20, 三十: 30 }[match[1]] || Number(match[1]) };
}

export function adjustmentStatus(change, today = localDate()) {
  if (change.status !== "pending") return change.status;
  const suggestedOn = change.date || (change.time && localDate(new Date(change.time)));
  return suggestedOn === today ? "pending" : "expired";
}
export function adjustmentLabel(change, status = adjustmentStatus(change)) {
  return (
    {
      pending: "等待确认",
      expired: "已过期",
      applied: change.mode === "automatic" ? "已自动调整" : "已确认调整",
      paused: "暂停调整",
      restored: "已恢复",
    }[status] || "历史调整"
  );
}
export const expiredAdjustmentMessage = "建议只在提出当天有效，请为今天的训练重新提出调整。";

function blockedReason(state, plan) {
  if (state.demo === false) return "请在“目标与计划”中手动调整训练时长。";
  if (!state.settings.ai) return "AI 演示已关闭，计划未改变。";
  if (state.settings.adjustmentHold) return state.settings.adjustmentHold;
  if (!plan || !isStructuredPlan(plan)) return "没有可调整的居家示例训练，请先在计划中添加。";
  if (plan.skipped) return "这次安排已跳过，请先恢复安排。";
  if (plan.done) return "这次训练已经完成，保留实际记录，不再调整。";
  if (state.activeWorkout?.planId === plan.id) return "这次训练已经开始，请结束当前训练后再调整。";
  if (state.workouts.some((w) => w.planId === plan.id))
    return "这项安排已有执行记录，演示暂不改动它。";
  if (state.profile.constraints?.trim())
    return "档案中有需要考虑的限制；演示无法评估，暂停自动与确认调整。";
  return "";
}

export function proposeAdjustment(state, { id, planId, minutes, reason, pauseReason = "", date }) {
  state.changes ||= [];
  const plan = state.plans.find((p) => p.id === planId);
  const change = {
    id,
    kind: "training",
    planId,
    reason,
    date,
    time: new Date().toISOString(),
    status: "pending",
  };
  state.changes.push(change);
  if (pauseReason) state.settings.adjustmentHold = pauseReason;
  const blocked =
    pauseReason ||
    blockedReason(state, plan) ||
    (date && plan.date !== date ? "本轮只演示今天的训练调整，其他日期的安排保持不变。" : "") ||
    (![10, 20, 30].includes(minutes) ? "仅支持 10、20 或 30 分钟的演示安排。" : "");
  if (blocked) {
    change.status = "paused";
    change.explanation = blocked;
    return change;
  }
  change.before = planTraining(plan);
  change.beforeStamp = stamp(plan);
  change.after = trainingFor(minutes);
  if (change.before.minutes === minutes) {
    change.status = "paused";
    change.explanation = "当前安排已经是这个时长，无需重复调整。";
    return change;
  }
  if (state.settings.autoAdjust && minutes >= 10 && minutes <= 20)
    applyAdjustment(state, id, "automatic");
  else
    change.explanation = state.settings.autoAdjust
      ? "超出已授权的 10–20 分钟范围，等待你确认。"
      : "未授权自动微调，等待你确认。";
  return change;
}

export function applyAdjustment(state, id, mode = "confirmed") {
  const change = state.changes.find((c) => c.id === id && c.kind === "training");
  if (!change || change.status !== "pending") return false;
  if (adjustmentStatus(change) === "expired") {
    change.status = "expired";
    change.explanation = expiredAdjustmentMessage;
    return false;
  }
  const plan = state.plans.find((p) => p.id === change.planId);
  const blocked =
    blockedReason(state, plan) ||
    (change.date && plan.date !== change.date ? "安排日期已经改变，请重新提出调整。" : "");
  if (blocked || stamp(plan) !== change.beforeStamp) {
    change.status = "paused";
    change.explanation = blocked || "计划在建议后发生过变化，请重新提出调整。";
    return false;
  }
  if (
    mode === "automatic" &&
    (!state.settings.autoAdjust || change.after.minutes < 10 || change.after.minutes > 20)
  )
    return false;
  plan.minutes = change.after.minutes;
  plan.training = structuredClone(change.after);
  plan.revision = (plan.revision || 0) + 1;
  change.afterStamp = stamp(plan);
  change.status = "applied";
  change.mode = mode;
  change.explanation =
    mode === "automatic"
      ? "已在授权范围内自动调整；仅影响这次尚未开始的训练。"
      : "已按你的确认调整；仅影响这次尚未开始的训练。";
  return true;
}

export function restoreAdjustment(state, id) {
  const change = state.changes.find((c) => c.id === id && c.kind === "training");
  const plan = state.plans.find((p) => p.id === change?.planId);
  if (!change || change.status !== "applied" || !plan) return "没有可恢复的调整。";
  if (state.activeWorkout?.planId === plan.id) return "训练正在进行，请结束后再恢复未来安排。";
  if (stamp(plan) !== change.afterStamp)
    return "已有后续计划变更，为避免覆盖，请先恢复最近一次调整。";
  plan.minutes = change.before.minutes;
  plan.training = structuredClone(change.before);
  plan.revision = (plan.revision || 0) + 1;
  change.status = "restored";
  change.restored = true;
  change.explanation = "已恢复调整前的安排；这张卡保留当时的修改记录。";
  // A prior applied change can be restored next, without accepting unrelated edits.
  const previous = [...state.changes]
    .reverse()
    .find((c) => c.kind === "training" && c.planId === plan.id && c.status === "applied");
  if (previous && JSON.stringify(previous.after) === JSON.stringify(change.before))
    previous.afterStamp = stamp(plan);
  return "已恢复原安排，已完成的训练记录保持不变。";
}

export function repeatWorkout(state, recordId, id, now = new Date()) {
  const record = state.workouts.find((w) => w.id === recordId);
  if (!record) throw Error("这条训练记录已不存在");
  const minutes = record.targetMinutes ?? record.duration;
  state.plans.push({
    id,
    ownerId: state.profileId,
    type: "workout",
    title: record.title,
    date: localDate(now),
    time: now.toTimeString().slice(0, 5),
    minutes,
    ...(record.prescription
      ? { training: { minutes, moves: structuredClone(record.prescription) } }
      : {}),
  });
}
// Compare completed sets only. A prescribed but skipped set is not exercise.
export function exerciseProgress(workouts) {
  const latest = new Map(),
    history = new Map();
  for (const w of [...workouts].sort((a, b) => a.date.localeCompare(b.date))) {
    const current = new Map();
    for (const m of w.completedSets || []) {
      if (!Number.isInteger(m.reps) || m.reps <= 0) continue;
      const row = current.get(m.exerciseId) || { date: w.date, sets: 0, reps: 0 };
      row.sets++;
      row.reps += m.reps;
      current.set(m.exerciseId, row);
    }
    const changes = [];
    for (const [exerciseId, value] of current) {
      const prev = latest.get(exerciseId);
      if (prev) changes.push({ exerciseId, prev, diff: value.reps - prev.reps });
      latest.set(exerciseId, value);
    }
    history.set(w.id, changes);
  }
  return { latest, history };
}

export function beginTraining(state, plan, id) {
  if (state.activeWorkout) return false;
  const training = plan ? planTraining(plan) : trainingFor(20);
  state.activeWorkout = {
    id,
    date: localDate(),
    planId: plan?.id || null,
    planRevision: plan?.revision || 0,
    title: plan?.title || "居家基础练习",
    targetMinutes: training.minutes,
    prescription: training.moves,
    moves: training.moves.map((m) => m.exerciseId),
    checked: [],
    startedAt: Date.now(),
  };
  return true;
}
export function sessionPrescription(session) {
  return (
    session.prescription || session.moves.map((exerciseId) => ({ exerciseId, sets: 2, reps: 5 }))
  );
}
export function trainingMinutes(session, now = Date.now()) {
  return Math.max(1, Math.round(sessionElapsed(session, now) / 60000));
}
// Short sets count toward the actual workload but do not meet the full target.
export function workoutComplete(record) {
  if (!record.prescription) return true;
  const moves = record.prescription;
  if (record.sets !== moves.reduce((n, move) => n + move.sets, 0)) return false;
  return (
    !record.completedSets ||
    record.completedSets.every(
      (set) => set.reps >= moves.find((move) => move.exerciseId === set.exerciseId)?.reps,
    )
  );
}
export function updateWorkoutPlan(state, plan) {
  if (!plan) return;
  const records = state.workouts.filter((w) => w.planId === plan.id);
  plan.done = records.some(workoutComplete);
  plan.progress = plan.done ? "complete" : records.length ? "partial" : "pending";
}

export function workoutPlanConflict(plan, date, revision) {
  if (!plan) return "原安排已不存在";
  if (plan.skipped) return "原安排已跳过";
  if (plan.date && date && plan.date !== date) return "原安排已改期";
  if (revision != null && (plan.revision || 0) !== revision) return "原安排已修改";
  return "";
}

export function freeActivityPlans(state, date) {
  const linked = new Set(state.workouts.map((w) => w.planId));
  return state.plans.filter(
    (p) =>
      p.type === "workout" &&
      !isStructuredPlan(p) &&
      (!date || p.date === date) &&
      !p.skipped &&
      !p.done &&
      !linked.has(p.id) &&
      state.activeWorkout?.planId !== p.id,
  );
}

// A walk may be recorded a day late from its own scheduled page. Keep both
// dates so that changing the plan on a second device never moves the walk.
export function activityLink(state, planId, date, plannedDate = date) {
  const plan = freeActivityPlans(state, plannedDate).find((p) => p.id === planId);
  if (!plan || !plannedDate || date < plannedDate || date > localDate())
    throw Error("请核对活动日期和安排，安排可能已更改或已有记录");
  return {
    planId,
    planDate: plan.date,
    planRevision: plan.revision || 0,
    planTitle: plan.title,
    planTime: plan.time,
    formerPlanId: undefined,
  };
}

export function workoutRecordConflict(plan, record, entry) {
  // Legacy manual entries did not carry a revision. Finishing later is
  // possible, but a walk before the new planned date cannot complete it.
  const date =
    record.prescription || record.date < plan?.date
      ? record.date
      : record.planDate || entry?.planDate || plan?.date;
  return workoutPlanConflict(plan, date, record.planRevision ?? entry?.planRevision);
}

// A pause is device-local. A second device may have moved or edited the plan
// while this device was training. Keep the original date, target and results.
function detachStaleTraining(record, plan) {
  if (!record.planId || !workoutRecordConflict(plan, record)) return false;
  record.formerPlanId = record.planId;
  record.planId = null;
  return true;
}

export function recoverWorkoutLinks(state) {
  const plans = new Map(state.plans.map((p) => [p.id, p]));
  const changed = new Set();
  const active = state.activeWorkout;
  if (active?.planId) {
    active.date ||= localDate(new Date(active.startedAt));
    detachStaleTraining(active, plans.get(active.planId));
  }
  const linkedActivities = new Set();
  for (const w of state.workouts) {
    if (!w.planId) continue;
    const plan = plans.get(w.planId);
    if (detachStaleTraining(w, plan)) {
      if (plan) changed.add(plan);
    } else if (!w.prescription) {
      linkedActivities.add(plan);
      if (!plan.done) changed.add(plan);
    }
  }
  // A correction on the other device can unlink a walk while its plan still
  // says complete. Do not carry the obsolete status into the weekly report.
  for (const plan of state.plans)
    if (
      plan.type === "workout" &&
      !isStructuredPlan(plan) &&
      plan.progress === "complete" &&
      !linkedActivities.has(plan)
    )
      changed.add(plan);
  // These versions can replace the current record during duplicate review.
  // Normal deleted records still ask before restoring to a changed plan.
  for (const d of state.deletedRecords)
    if (d.kind === "workouts" && d.duplicateOf && d.record.planId)
      detachStaleTraining(d.record, plans.get(d.record.planId));
  for (const plan of changed) updateWorkoutPlan(state, plan);
}
export function trainingResult(prescription, checked, actualReps = {}) {
  const completedSets = [];
  for (const move of prescription) {
    for (let i = 0; i < move.sets; i++) {
      const key = move.exerciseId + "-" + i;
      if (!checked.includes(key)) continue;
      const reps = actualReps[key] ?? move.reps;
      if (!Number.isInteger(reps) || reps < 1 || reps > 100)
        throw Error("每组实际次数请填 1 至 100 的整数");
      completedSets.push({ exerciseId: move.exerciseId, set: i + 1, reps, key });
    }
  }
  if (!completedSets.length) throw Error("请先记录至少一组");
  return {
    completedSets,
    sets: completedSets.length,
    moves: [...new Set(completedSets.map((m) => m.exerciseId))],
  };
}
function addTraining(state, record) {
  if (
    state.workouts.some((w) => w.id === record.id) ||
    state.deletedRecords?.some((d) => d.kind === "workouts" && d.record.id === record.id)
  )
    throw Error("本次训练已有记录，请先核对训练历史或已删除记录");
  state.workouts.push(record);
  const plan = state.plans.find((p) => p.id === record.planId);
  if (!detachStaleTraining(record, plan)) updateWorkoutPlan(state, plan);
}
export function logPlannedTraining(state, planId, id, duration, actualReps) {
  const plan = state.plans.find((p) => p.id === planId);
  if (
    !plan ||
    !isStructuredPlan(plan) ||
    plan.date > localDate() ||
    plan.done ||
    plan.skipped ||
    state.activeWorkout?.planId === planId ||
    state.workouts.some((w) => w.planId === planId)
  )
    throw Error("安排已变更或已有训练，请先核对");
  const training = planTraining(plan);
  addTraining(state, {
    id,
    planId,
    planRevision: plan.revision || 0,
    title: plan.title,
    date: plan.date,
    duration,
    targetMinutes: training.minutes,
    prescription: training.moves,
    ...trainingResult(training.moves, Object.keys(actualReps), actualReps),
    source: "补记训练",
  });
}
export function finishTraining(state) {
  const s = state.activeWorkout;
  if (!s?.checked.length) return false;
  const prescription = sessionPrescription(s);
  addTraining(state, {
    id: s.id,
    planId: s.planId || null,
    ...(s.formerPlanId ? { formerPlanId: s.formerPlanId } : {}),
    planRevision: s.planRevision || 0,
    date: s.date || localDate(new Date(s.startedAt)),
    title: s.title || "居家基础练习",
    duration: trainingMinutes(s),
    targetMinutes: s.targetMinutes ?? 20,
    prescription: structuredClone(prescription),
    ...trainingResult(prescription, s.checked, s.actualReps),
    source: "逐组记录",
  });
  state.activeWorkout = null;
  return true;
}
export function batchEntries(state, batchId) {
  return [state, ...Object.values(state.otherProfiles || {})].flatMap((p) =>
    (p.meals || [])
      .filter((m) => m.batchId === batchId)
      .map((m) => ({ ...m, profileId: p.profileId, profileName: p.profile?.name })),
  );
}
export function allocatedServings(state, batch, excludeMealId) {
  const profiles = [state, ...Object.values(state.otherProfiles || {})];
  const { syncHeld } = batchReservations(batch, profiles, { excludeMealId });
  return Object.values(syncHeld).reduce((a, b) => a + b, 0);
}
function findBatch(state, batchId) {
  return [state, ...Object.values(state.otherProfiles || {})]
    .flatMap((p) => p.batches || [])
    .find((b) => b.id === batchId);
}
export function batchBalance(state, batch, excludeMealId) {
  const used = allocatedServings(state, batch, excludeMealId);
  const left = batch.servings - (batch.reservedPortions || 0) - used;
  return Math.abs(left) <= PORTION_TOLERANCE ? 0 : portionTotal(left);
}
export function remainingServings(state, batchId, excludeMealId) {
  const batch = findBatch(state, batchId);
  return batch ? Math.max(0, batchBalance(state, batch, excludeMealId)) : 0;
}
export function gramsForServings(batch, portions) {
  if (!batch?.cookedGrams) return null;
  const grams = (portions * batch.cookedGrams) / batch.servings;
  // Avoid 99.9999999999 g after subtracting portions from a non-divisible pot.
  const rounded = Number(grams.toFixed(2));
  return Math.abs(grams - rounded) < 1e-7 ? rounded : grams;
}
export function remainingGrams(state, batchId, excludeMealId) {
  return gramsForServings(
    findBatch(state, batchId),
    remainingServings(state, batchId, excludeMealId),
  );
}
export function cookedPortion(batch, grams) {
  if (!batch?.cookedGrams || !Number.isFinite(grams) || grams <= 0 || grams > batch.cookedGrams)
    throw Error("请核对本次制作的熟重和实际摄入克数");
  const batchPortions = (grams * batch.servings) / batch.cookedGrams;
  return {
    batchId: batch.id,
    batchPortions,
    batchUnit: "g",
    recipeId: batch.recipeId,
    items: portionItems(batch, batchPortions),
  };
}
export function portionItems(batch, portion) {
  return batch.items.map((i) => ({
    ...structuredClone(i),
    grams: (i.grams * portion) / batch.servings,
  }));
}

export function toggleTrainingSet(session, key, now = Date.now()) {
  if (session.checked.includes(key)) {
    session.checked = session.checked.filter((k) => k !== key);
    delete session.actualReps?.[key];
    if (session.manualRest?.key === key) delete session.manualRest;
  } else {
    session.checked.push(key);
    session.manualRest = { key, untilElapsed: sessionElapsed(session, now) + 45000 };
  }
}
