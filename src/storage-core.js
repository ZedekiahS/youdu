import { validateProfileRecords, validDate } from "./validate-profile.js";
import {
  batchReservations,
  portionTotal,
  recoverRoundedPortions,
  refreshSharedBatches,
  snapshotReservations,
} from "./batch-portions.js";
import { pauseSession } from "./follow-clock.js";
import { reportCrc32 } from "./report-files.js";
import { recoverDuplicates } from "./recovered-records.js";
import { recoverMissingReports } from "./report-management.js";
export const SCHEMA_VERSION = 2;
const lists = [
  "batchAdjustments",
  "weights",
  "meals",
  "workouts",
  "plans",
  "reports",
  "batches",
  "changes",
  "saved",
  "shopping",
  "sharedRecipes",
  "family",
];
const owned = [
  "batchAdjustments",
  "weights",
  "meals",
  "workouts",
  "plans",
  "reports",
  "batches",
  "measurements",
  "indicators",
  "pendingMeals",
  "customFoods",
];
export function mealEntryRoute([page, tab] = []) {
  return (
    ["food-detail", "recipe", "cook", "batch"].includes(page) ||
    (page === "food" && ["foods", "recipes", "prepared"].includes(tab))
  );
}
export function migrateState(input, id = "legacy-local", route) {
  if (!input || ![1, 2].includes(input.version) || !input.profile || !Array.isArray(input.meals))
    throw Error("不支持的档案版本或结构；原数据未覆盖");
  const s = structuredClone(input);
  s.version = 2;
  s.profileId ||= id;
  s.otherProfiles ||= {};
  for (const k of lists) s[k] ||= [];
  for (const k of [
    "measurements",
    "indicators",
    "combos",
    "deletedRecords",
    "pendingMeals",
    "customFoods",
  ])
    s[k] ||= [];
  // Older forms accepted whitespace. Preserve the record and its evidence while
  // making the missing text explicit, including recoverable records and history.
  for (const record of [
    ...s.pendingMeals,
    ...s.deletedRecords.filter((d) => d?.kind === "pendingMeals").map((d) => d.record),
  ]) {
    for (const item of [
      record,
      ...(Array.isArray(record?.corrections) ? record.corrections.map((c) => c?.before) : []),
    ]) {
      if (typeof item?.title === "string" && !item.title.trim()) item.title = "未注明食品名称";
      if (typeof item?.amountText === "string" && !item.amountText.trim())
        item.amountText = "未注明份量";
    }
  }
  if (s.removedMeal) {
    if (
      !s.meals.some((m) => m.id === s.removedMeal.id) &&
      !s.deletedRecords.some((d) => d.kind === "meals" && d.record.id === s.removedMeal.id)
    )
      s.deletedRecords.push({ kind: "meals", record: s.removedMeal, deletedAt: null });
    delete s.removedMeal;
  }
  recoverRoundedPortions(s);
  for (const k of [
    "chats",
    "water",
    "moods",
    "completeness",
    "customRecipes",
    "cookingDrafts",
    "shoppingChecked",
    "shoppingServings",
    "ingredientChecks",
  ])
    s[k] ||= {};
  const context = s.recordContext;
  if (
    !mealEntryRoute(route) ||
    !validDate(context?.date) ||
    !["早餐", "午餐", "晚餐", "加餐"].includes(context.meal) ||
    (context.pendingId &&
      !s.pendingMeals.some(
        (m) => m.id === context.pendingId && m.date === context.date && m.meal === context.meal,
      ))
  )
    delete s.recordContext;
  // Food view preferences now live in sessionStorage.
  delete s.foodViews;
  s.settings ||= {};
  s.settings.cloudAI = false;
  s.settings.sync = false;
  for (const k of owned) for (const r of s[k] || []) r.ownerId ||= s.profileId;
  refreshSharedBatches(s);
  recoverDuplicates(s);
  recoverMissingReports(s);
  return s;
}
export function profileSnapshot(s) {
  const copy = structuredClone(s);
  delete copy.otherProfiles;
  delete copy.loadError;
  delete copy.localSaveRevision;
  delete copy.recordContext;
  if (copy.activeWorkout) pauseSession(copy.activeWorkout);
  return copy;
}
// A single-profile backup reserves other members' allocations without exporting their records.
export function backupSnapshot(state) {
  const copy = profileSnapshot(state);
  recoverDuplicates(copy);
  recoverMissingReports(copy);
  delete copy.recipeEdits;
  delete copy.syncEdits;
  delete copy.syncPendingUploads;
  delete copy.syncReceivedAt;
  delete copy.reportsDeferred;
  for (const d of Object.values(copy.cookingDrafts || {})) pauseSession(d);
  const profiles = [state, ...Object.values(state.otherProfiles || {})];
  for (const b of copy.batches) {
    snapshotReservations(b, profiles, state.profileId);
    const held = Object.values(b.syncHeld).reduce((a, n) => a + n, 0);
    b.reservedPortions = portionTotal((b.reservedPortions || 0) + held);
    delete b.syncHeld;
    delete b.syncPortions;
  }
  return copy;
}
export function switchProfile(s, id) {
  const target = s.otherProfiles[id];
  if (!target) throw Error("未找到本机档案");
  const next = migrateState(target);
  next.otherProfiles = { ...s.otherProfiles, [s.profileId]: profileSnapshot(s) };
  delete next.otherProfiles[id];
  refreshSharedBatches(next);
  return next;
}
// Permanently removes another profile from this device. What its owner ate from
// a shared batch stays reserved, so those portions cannot be eaten twice.
export function removeProfile(s, id) {
  if (!s.otherProfiles?.[id]) throw Error("未找到本机档案");
  const profiles = [s, ...Object.values(s.otherProfiles)];
  for (const p of profiles)
    if (p.profileId !== id)
      for (const b of p.batches || [])
        Object.assign(b, batchReservations(b, profiles, { owner: p.profileId }));
  delete s.otherProfiles[id];
}
export function validateBackup(input) {
  if (input?.format !== "youdu-backup" || input.version !== 2 || !input.state)
    throw Error("只接受有度 v2 备份；原档案保持不变");
  const s = migrateState(input.state);
  // Unfinished recipe forms belong to the local editor only.
  delete s.recipeEdits;
  delete s.syncEdits;
  delete s.syncPendingUploads;
  if (typeof s.profile.name !== "string" || s.profile.name.length > 80) throw Error("档案名称无效");
  if (!Array.isArray(input.files) || input.files.length > 50000) throw Error("文件清单无效");
  for (const key of owned) {
    if (!Array.isArray(s[key]) || s[key].length > 50000) throw Error("记录集合无效");
    const ids = new Set();
    for (const r of s[key]) {
      if (!r || typeof r.id !== "string" || ids.has(r.id)) throw Error("记录编号无效或重复");
      ids.add(r.id);
      if (r.date && !/^\d{4}-\d{2}-\d{2}$/.test(r.date)) throw Error("记录日期无效");
    }
  }
  for (const meal of s.meals) {
    if (!Array.isArray(meal.items) || !meal.items.length) throw Error("餐食结构无效");
    for (const i of meal.items) {
      if (
        typeof i.foodId !== "string" ||
        !Number.isFinite(i.grams) ||
        // validateProfileRecords below also checks zeroes against legacy recipe portions.
        i.grams < 0 ||
        !i.snapshot?.nutrients
      )
        throw Error("食品快照或份量无效");
      for (const v of Object.values(i.snapshot.nutrients))
        if (v !== null && (!Number.isFinite(v) || v < 0)) throw Error("营养数值无效");
    }
  }
  validateProfileRecords(s, { recoverRoundedShares: true });
  const reports = new Map(s.reports.map((r) => [r.id, r]));
  const checks = input.fileCrc32;
  if (
    checks !== undefined &&
    (!checks ||
      typeof checks !== "object" ||
      Array.isArray(checks) ||
      Object.keys(checks).length !== reports.size)
  )
    throw Error("报告原件校验清单无效");
  for (const f of input.files) {
    const report = reports.get(f?.id);
    if (!report || !["application/pdf", "image/png", "image/jpeg", "image/webp"].includes(f.type))
      throw Error("报告文件结构无效");
    let size;
    if (f.blob instanceof Blob) {
      size = f.blob.size;
      if (f.type !== f.blob.type || !size || 4 * Math.ceil(size / 3) > 22 * 1024 * 1024)
        throw Error("报告文件结构无效");
    } else {
      if (
        typeof f.base64 !== "string" ||
        !f.base64.length ||
        f.base64.length > 22 * 1024 * 1024 ||
        f.base64.length % 4 !== 0 ||
        !/^[A-Za-z0-9+/]+={0,2}$/.test(f.base64)
      )
        throw Error("报告文件结构无效");
      // Count decoded bytes without allocating another copy of a large report.
      const padding = f.base64.endsWith("==") ? 2 : f.base64.endsWith("=") ? 1 : 0;
      size = (f.base64.length / 4) * 3 - padding;
    }
    // Older backups can omit these fields. Only fill them on the migrated copy.
    report.size ??= size;
    report.type ??= f.type;
    if (report.size !== size) throw Error("报告原件大小不符：" + (report.name || report.id));
    if (report.type !== f.type) throw Error("报告原件类型不符：" + (report.name || report.id));
    if (checks && (!Object.hasOwn(checks, f.id) || checks[f.id] !== reportCrc32(f)))
      throw Error("报告原件损坏，校验失败：" + (report.name || report.id));
  }
  const ids = new Set(input.files.map((f) => f.id));
  if (ids.size !== input.files.length) throw Error("文件重复");
  if (s.reports.some((r) => !ids.has(r.id))) throw Error("备份缺少报告原件");
  delete s.otherProfiles;
  return { state: s, files: input.files };
}
export function asNewProfile(backup, newId, makeId) {
  const data = validateBackup(backup),
    s = data.state,
    reportIds = new Map(s.reports.map((r) => [r.id, makeId()]));
  delete s.reportDeletions;
  delete s.lastSyncAt;
  delete s.syncReceivedAt;
  delete s.reportsDeferred;
  delete s.syncBase;
  delete s.waterCorrected;
  delete s.waterTotals;
  delete s.syncStamps;
  delete s.syncTombstones;
  const batchIds = new Map(s.batches.map((b) => [b.id, makeId()]));
  for (const b of s.batches) {
    b.id = batchIds.get(b.id);
    b.detachedFromFamily = true;
  }
  for (const r of [
    ...s.meals,
    ...s.batchAdjustments,
    ...s.deletedRecords
      .filter((d) => d.kind === "meals" || d.kind === "batchAdjustments")
      .map((d) => d.record),
  ]) {
    if (r.batchId) r.batchId = batchIds.get(r.batchId) || r.batchId;
    for (const c of r.corrections || [])
      if (c.before.batchId) c.before.batchId = batchIds.get(c.before.batchId) || c.before.batchId;
  }
  for (const d of Object.values(s.cookingDrafts)) {
    d.id = makeId();
    pauseSession(d);
  }
  s.profileId = newId;
  s.profile.name = s.profile.name.slice(0, 76) + "（恢复）";
  s.settings.cloudAI = false;
  s.settings.sync = false;
  for (const k of owned)
    for (const r of s[k]) {
      r.ownerId = newId;
      if (k === "reports") r.id = reportIds.get(r.id);
      if (k === "indicators") r.reportId = reportIds.get(r.reportId) || r.reportId;
    }
  for (const d of s.deletedRecords) {
    d.record.ownerId = newId;
    if (d.kind === "indicators")
      d.record.reportId = reportIds.get(d.record.reportId) || d.record.reportId;
  }
  for (const records of [...owned.map((k) => s[k]), s.deletedRecords.map((d) => d.record)])
    for (const r of records)
      for (const c of r.corrections || []) {
        c.before.ownerId = newId;
        if (c.before.reportId)
          c.before.reportId = reportIds.get(c.before.reportId) || c.before.reportId;
      }
  if (s.activeWorkout) {
    pauseSession(
      s.activeWorkout,
      s.activeWorkout.pausedAt || s.activeWorkout.follow?.pausedAt || s.activeWorkout.startedAt,
    );
    s.activeWorkout.ownerId = newId;
  }
  data.files = data.files.map((f) => ({ ...f, id: reportIds.get(f.id) }));
  return data;
}

// Local storage keeps each distinct food snapshot once. Records keep a
// reference, so a long diary does not repeat the same source evidence for
// every meal, correction and deleted copy. Backups stay in the plain format.
export const PACKED_FORMAT = "youdu-packed";
export function packState(state) {
  const ids = new Map(),
    table = [];
  const body = JSON.stringify(state, (key, value) => {
    if (key === "snapshot" && value && typeof value === "object" && !Array.isArray(value)) {
      const json = JSON.stringify(value);
      let index = ids.get(json);
      if (index === undefined) {
        index = table.length;
        ids.set(json, index);
        table.push(json);
      }
      return { $snapshot: index };
    }
    return value;
  });
  return `{"format":"${PACKED_FORMAT}","version":1,"snapshots":[${table.join(",")}],"state":${body}}`;
}
function restoreSnapshots(node, table) {
  if (Array.isArray(node)) {
    for (const item of node) restoreSnapshots(item, table);
    return;
  }
  if (!node || typeof node !== "object") return;
  for (const [key, value] of Object.entries(node)) {
    if (key === "snapshot" && value && typeof value === "object" && "$snapshot" in value) {
      const snapshot = table[value.$snapshot];
      if (!Number.isInteger(value.$snapshot) || !snapshot || typeof snapshot !== "object")
        throw Error("存储中的食品快照缺失；原数据未覆盖");
      node[key] = structuredClone(snapshot);
    } else restoreSnapshots(value, table);
  }
}
// Accepts both the packed format and the earlier plain JSON.
export function unpackState(text) {
  const data = JSON.parse(text);
  if (data?.format !== PACKED_FORMAT) return data;
  if (data.version !== 1 || !Array.isArray(data.snapshots) || !data.state)
    throw Error("存储格式无法识别；原数据未覆盖");
  restoreSnapshots(data.state, data.snapshots);
  return data.state;
}
