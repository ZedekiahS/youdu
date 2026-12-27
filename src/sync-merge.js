// Record-level merge for LAN sync between two copies of the same profile.
//
// Every local save stamps what changed (stampChanges): records get `syncAt`,
// keyed values (water, profile fields, …) and whole values (settings, …) get an
// entry in `syncStamps`, and records that disappear without a recoverable copy
// (for example a permanently deleted report) leave a tombstone. Merging then
// keeps, for each record or value, the side changed most recently. Soft-deleted
// records stay recoverable on both devices.
import { validateProfileRecords } from "./validate-profile.js";
import {
  batchReservations,
  batchReviewTotal,
  supplementSharedBatch,
  PORTION_TOLERANCE,
} from "./batch-portions.js";
import { resolveWorkoutDuplicates, workoutDuplicates } from "./record-history.js";
import {
  confirmRecovered,
  nextChangeTime,
  recoverDuplicates,
  recoveredGroups,
  separateFinishes,
  stampOf,
} from "./recovered-records.js";
import { workoutComplete } from "./workflows.js";
import { reviewReports } from "./report-conflicts.js";
import { recoverMissingReports } from "./report-management.js";

export const SYNC_LISTS = [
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
  "combos",
  "family",
  "changes",
];
export const SYNC_MAPS = [
  "water",
  "moods",
  "completeness",
  "chats",
  "cookingDrafts",
  "recipeDrafts",
  "customRecipes",
  "shoppingChecked",
  "shoppingServings",
  "ingredientChecks",
];
const recipeLists = ["saved", "shopping"];
export const SYNC_VALUES = ["settings", "sharedRecipes", "recordingMode"];
export const profileFields = {
  name: "姓名",
  height: "身高（厘米）",
  preference: "饮食偏好",
  constraints: "限制",
  goal: "目标",
  targetWeight: "目标体重（千克）",
  kcal: "能量目标（千卡）",
  proteinTarget: "蛋白质目标（克）",
  fiberTarget: "膳食纤维目标（克）",
  sodiumLimit: "钠上限（毫克）",
  sex: "性别",
  birthYear: "出生年份",
  activity: "活动水平",
};
const profileValue = (profile, field) => profile?.[field] ?? "";
// Snapshots never change after a record is made, so comparing without them is
// enough and much cheaper on long diaries.
const sig = (v) =>
  JSON.stringify(v, (k, x) => (k === "snapshot" || k === "syncAt" ? undefined : x)) ?? "";
// Separately correcting the same value creates two different history times,
// which is not a decision the person can make from two identical readings.
const reviewedValue = (v) =>
  JSON.stringify(v, (k, x) =>
    ["syncAt", "updatedAt", "corrections", "ownerId", "restoredFrom"].includes(k) ? undefined : x,
  );
const includesRevision = (record, prior) =>
  record.corrections?.some(
    ({ before }) =>
      stampOf(before) === stampOf(prior) && reviewedValue(before) === reviewedValue(prior),
  );
const key = (kind, id) => kind + ":" + id;
function waterReading(amount, total) {
  return (
    amount +
    " 毫升" +
    (Number.isFinite(total) && amount > total
      ? "（更正为 " + total + "，又喝了 " + (amount - total) + " 毫升）"
      : "")
  );
}
const reviewable = new Set([
  "profile",
  "waterTotal",
  "weights",
  "measurements",
  "meals",
  "workouts",
  "customFoods",
  "indicators",
  "pendingMeals",
  "customRecipes",
  "recipeDrafts",
  "shoppingServings",
]);

function stampProfile(prev, next, now) {
  if (!prev || !next || prev === next) return;
  // A merge sets its own stamps; do not restamp what it took from the other device.
  if (prev.lastSyncAt !== next.lastSyncAt || prev.syncReceivedAt !== next.syncReceivedAt) return;
  const stamps = { ...(next.syncStamps || {}) },
    tombstones = [...(next.syncTombstones || [])];
  let changed = false;
  // Retain the version seen before the first unsent edit, not a second copy
  // of a potentially long diary. The two devices' clocks can differ.
  function trackEdit(kind, id, from, at) {
    if (!reviewable.has(kind) || !(prev.lastSyncAt || prev.syncPendingUploads?.length)) return;
    const k = key(kind, id);
    next.syncEdits ||= {};
    next.syncEdits[k] = { from: prev.syncEdits?.[k]?.from ?? from, at };
  }
  const bury = (kind, id, from) => {
    const index = tombstones.findIndex((t) => t.kind === kind && t.id === id);
    const tomb = { kind, id, at: nextChangeTime(now, from, tombstones[index]?.at || "") };
    if (kind === "indicators") tomb.from = from;
    tombstones[index < 0 ? tombstones.length : index] = tomb;
    changed = true;
  };
  const softDeleted = deletedByKey(next);
  const previouslyDeleted = deletedByKey(prev);
  for (const kind of SYNC_LISTS) {
    const before = new Map((prev[kind] || []).map((r) => [r.id, r]));
    for (const r of next[kind] || []) {
      const old = before.get(r.id);
      before.delete(r.id);
      if (old === r) continue;
      if (!old || sig(old) !== sig(r)) {
        // An edit (including a restore) follows the version we actually saw,
        // even if the other device's clock runs ahead of ours.
        const prior = old ? stampOf(old) : previouslyDeleted.get(key(kind, r.id))?.deletedAt;
        if (!old && prior) r.restoredFrom = prior;
        r.syncAt = prior ? nextChangeTime(now, prior) : now;
        if (old) trackEdit(kind, r.id, prior, r.syncAt);
      }
    }
    for (const [id, old] of before) {
      const deleted = softDeleted.get(key(kind, id));
      if (deleted) deleted.deletedAt = nextChangeTime(deleted.deletedAt || now, stampOf(old));
      else bury(kind, id, stampOf(old));
    }
  }
  const live = new Set(SYNC_LISTS.flatMap((k) => (next[k] || []).map((r) => key(k, r.id))));
  for (const d of prev.deletedRecords || []) {
    const k = key(d.kind, d.record?.id);
    if (!softDeleted.has(k) && !live.has(k))
      bury(d.kind, d.record?.id, d.deletedAt || stampOf(d.record));
  }
  for (const m of SYNC_MAPS) {
    const a = prev[m] || {},
      b = next[m] || {};
    if (a === b) continue;
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    if (m === "water") for (const day of Object.keys(next.waterCorrected || {})) keys.add(day);
    for (const k of keys) {
      const newTotal =
        m === "water" &&
        next.waterCorrected?.[k] &&
        prev.waterCorrected?.[k] !== next.waterCorrected[k];
      if (sig(a[k]) !== sig(b[k]) || newTotal) {
        const tag = key(m, k);
        const prior = stamps[tag] || "";
        // Older clients saved a boolean and sent the water timestamp. Freeze
        // that original stamp before the first new addition changes it.
        if (
          m === "water" &&
          prior &&
          prev.waterCorrected?.[k] === true &&
          next.waterCorrected?.[k] === true
        )
          next.waterCorrected[k] = prior;
        stamps[tag] = prior ? nextChangeTime(now, prior) : now;
        // A total correction changes the baseline. Keep its own revision
        // after the upload receipt clears the local pending marker.
        if (newTotal) {
          const total = key("waterTotal", k);
          trackEdit("waterTotal", k, stamps[total] || "", stamps[tag]);
          stamps[total] = stamps[tag];
          next.waterTotals = { ...next.waterTotals, [k]: b[k] || 0 };
        }
        if (k in b && (k in a || m === "recipeDrafts" || m === "shoppingServings"))
          trackEdit(m, k, prior, stamps[tag]);
        changed = true;
      }
    }
  }
  for (const kind of recipeLists) {
    const before = new Set(prev[kind]),
      after = new Set(next[kind]);
    for (const id of new Set([...before, ...after])) {
      if (before.has(id) === after.has(id)) continue;
      // An absent item with a stamp records an explicit removal.
      stamps[key(kind, id)] = now;
      changed = true;
    }
  }
  for (const field of Object.keys(profileFields)) {
    if (profileValue(prev.profile, field) === profileValue(next.profile, field)) continue;
    const tag = key("profile", field);
    const prior = stamps[tag] || stamps.profile || "";
    stamps[tag] = nextChangeTime(now, prior);
    trackEdit("profile", field, prior, stamps[tag]);
    changed = true;
  }
  for (const v of SYNC_VALUES)
    if (prev[v] !== next[v] && sig(prev[v]) !== sig(next[v])) {
      stamps[v] = now;
      changed = true;
    }
  if (changed) {
    next.syncStamps = stamps;
    next.syncTombstones = tombstones;
  }
}
// Called on every save, for the open profile and the others kept on this device.
export function stampChanges(prev, next, now = new Date().toISOString()) {
  if (!prev || !next || prev === next) return;
  const before = new Map(
    [prev, ...Object.values(prev.otherProfiles || {})].map((p) => [p.profileId, p]),
  );
  stampProfile(before.get(next.profileId), next, now);
  for (const p of Object.values(next.otherProfiles || {}))
    stampProfile(before.get(p.profileId), p, now);
}

const dayRecords = (s, date) =>
  sig(
    ["meals", "pendingMeals"].map((k) =>
      (s[k] || []).filter((r) => r.date === date).sort((a, b) => a.id.localeCompare(b.id)),
    ),
  );
const deletedByKey = (s) =>
  new Map((s.deletedRecords || []).map((d) => [key(d.kind, d.record?.id), d]));
const datedSort = (list) =>
  list.every((r) => typeof r.date === "string")
    ? list.sort((a, b) => a.date.localeCompare(b.date))
    : list;

// Returns the merged profile and counts; neither input is changed. Throws when
// the result would not be a valid profile, so nothing is saved.
export function mergeProfiles(
  local,
  remote,
  now = new Date().toISOString(),
  family = [],
  choices = new Map(),
  { reviewWeights = false, reviewWater = false } = {},
) {
  if (local.profileId !== remote.profileId) throw Error("不是同一个档案，不能合并");
  const out = structuredClone(local),
    theirs = structuredClone(remote);
  recoverDuplicates(out);
  recoverDuplicates(theirs);
  recoverMissingReports(out);
  recoverMissingReports(theirs);
  const holdReports = reviewReports(out, theirs, choices, now);
  const counts = { added: 0, updated: 0, removed: 0 };
  const decisions = [];
  // A choice only applies to the two versions the person actually reviewed.
  function chooseEdit(kind, id, mine, other, mineAt, otherAt) {
    const k = key(kind, id),
      edit = out.syncEdits?.[k];
    if (!edit || edit.at !== mineAt) return;
    if (edit.from === otherAt) {
      // A pending edit from an older client can still predate its own base.
      if (mineAt > otherAt) return;
      edit.at = nextChangeTime(now, otherAt);
      return { mine: true, at: edit.at };
    }
    if (reviewedValue(mine) === reviewedValue(other)) return;
    const choiceKey = JSON.stringify([kind, id, mineAt, otherAt]);
    const choice = choices.get(choiceKey);
    if (choice !== "local" && choice !== "remote") {
      decisions.push({
        key: choiceKey,
        kind,
        id,
        options: [
          { value: "local", record: mine },
          { value: "remote", record: other },
        ],
      });
      return;
    }
    const at = nextChangeTime(now, mineAt, otherAt);
    out.syncEdits[k] = { from: otherAt, at };
    return { mine: choice === "local", at };
  }
  const tombs = new Map();
  for (const t of [...(out.syncTombstones || []), ...(theirs.syncTombstones || [])]) {
    const k = key(t.kind, t.id);
    if (!tombs.has(k) || tombs.get(k).at < t.at) tombs.set(k, t);
  }
  const ourDeleted = deletedByKey(out),
    theirDeleted = deletedByKey(theirs);
  const keptDeleted = (out.deletedRecords || []).filter((d) => !SYNC_LISTS.includes(d.kind));
  const reviewedSessions = new Set(
    [...ourDeleted.values(), ...theirDeleted.values()]
      .filter((d) => d.kind === "workouts" && d.duplicateOf)
      .map((d) => d.duplicateOf),
  );
  const mergedDeleted = [];
  for (const kind of SYNC_LISTS) {
    const ours = new Map((out[kind] || []).map((r) => [r.id, r])),
      their = new Map((theirs[kind] || []).map((r) => [r.id, r]));
    const ids = new Set([...ours.keys(), ...their.keys()]);
    for (const d of [...ourDeleted.values(), ...theirDeleted.values()])
      if (d.kind === kind) ids.add(d.record.id);
    const list = [];
    for (const id of ids) {
      const k = key(kind, id);
      // Candidates in order of preference when their times are equal.
      const options = [
        ours.has(id) && { live: ours.get(id), at: stampOf(ours.get(id)), mine: true },
        ourDeleted.has(k) && { gone: ourDeleted.get(k), at: ourDeleted.get(k).deletedAt || "" },
        tombs.has(k) && { tomb: true, at: tombs.get(k).at },
        their.has(id) && { live: their.get(id), at: stampOf(their.get(id)) },
        theirDeleted.has(k) && {
          gone: theirDeleted.get(k),
          at: theirDeleted.get(k).deletedAt || "",
        },
      ].filter(Boolean);
      let best = options.reduce((a, b) => (b.at > a.at ? b : a));
      // An old device may have deleted the original again. Keep the later
      // deletion, but recover the version containing the actual corrections.
      if (best.gone && ourDeleted.has(k) && theirDeleted.has(k)) {
        const other = best.gone === ourDeleted.get(k) ? theirDeleted.get(k) : ourDeleted.get(k);
        if (
          !other.duplicateOf &&
          !best.gone.duplicateOf &&
          includesRevision(other.record, best.gone.record)
        )
          best.gone.record = other.record;
      }
      const gone = ourDeleted.get(k) || theirDeleted.get(k);
      const live = ours.get(id) || their.get(id);
      // A deletion carries the exact record that was visible on that device.
      // Never discard a different correction simply because deletion was later.
      if (
        reviewWeights &&
        reviewable.has(kind) &&
        !best.tomb &&
        live &&
        gone &&
        !gone.duplicateOf &&
        live.restoredFrom !== (gone.deletedAt || "") &&
        reviewedValue(live) !== reviewedValue(gone.record) &&
        !includesRevision(gone.record, live)
      ) {
        const decisionKey = JSON.stringify([
          "deletion",
          kind,
          id,
          stampOf(live),
          gone.deletedAt,
          stampOf(gone.record),
        ]);
        const choice = choices.get(decisionKey);
        if (choice !== "keep" && choice !== "delete") {
          const e = Error("一端更正了记录，另一端删除了它，请核对后再同步。");
          e.recordConflicts = [
            {
              kind,
              id,
              key: decisionKey,
              removed: gone.record,
              edited: live,
              deletedHere: !!ourDeleted.get(k),
              options: [
                { value: "keep", label: "保留更正后的记录" },
                { value: "delete", label: "移到已删除记录，保留更正历史供恢复" },
              ],
            },
          ];
          throw e;
        }
        const at = nextChangeTime(now, stampOf(live), gone.deletedAt || "");
        // If the device that deleted it also made a different correction,
        // retain that reading as an undoable version of the reconciliation.
        if (
          (kind === "weights" || kind === "measurements") &&
          !includesRevision(live, gone.record)
        ) {
          const before = { ...gone.record };
          delete before.corrections;
          const missing = (gone.record.corrections || []).filter(
            (c) => !includesRevision(live, c.before),
          );
          live.corrections = [...(live.corrections || []), ...missing, { before, changedAt: at }];
        }
        if (choice === "keep") {
          live.restoredFrom = gone.deletedAt || "";
          live.syncAt = at;
          best = { live, mine: ours.has(id), at };
        } else {
          best = { gone: { ...gone, record: live, deletedAt: at }, at };
        }
        if (out.syncEdits?.[k]) delete out.syncEdits[k];
      }
      if (
        best.gone &&
        live &&
        includesRevision(live, best.gone.record) &&
        reviewedValue(live) === reviewedValue(best.gone.record)
      )
        best.gone.record = live;
      if (best.live && ours.has(id) && their.has(id)) {
        const a = ours.get(id),
          b = their.get(id);
        if (
          kind === "plans" &&
          a.type === "workout" &&
          b.type === "workout" &&
          (a.revision || 0) !== (b.revision || 0)
        ) {
          const mine = (a.revision || 0) > (b.revision || 0);
          best = { live: mine ? a : b, mine };
        }
        if (kind === "workouts" && !reviewedSessions.has(id) && separateFinishes(a, b)) {
          list.push(a, b);
          continue;
        }
        const decision = chooseEdit(kind, id, a, b, stampOf(a), stampOf(b));
        if (decision) {
          best = { ...decision, live: decision.mine ? a : b };
          best.live.syncAt = decision.at;
        }
      }
      if (best.live) {
        list.push(best.live);
        if (ours.has(id) && !best.mine && sig(best.live) !== sig(ours.get(id))) counts.updated++;
      } else {
        if (best.gone) mergedDeleted.push(best.gone);
      }
    }
    // Local order first, then new records; dated lists stay in date order.
    const order = new Map([...ours.keys(), ...their.keys()].map((id, i) => [id, i]));
    out[kind] = datedSort(list.sort((a, b) => order.get(a.id) - order.get(b.id)));
  }
  out.deletedRecords = [...keptDeleted, ...mergedDeleted];
  // Match answers to a pending intake before calculating shared batch usage.
  // A stale paused timer may also have been completed by the other device.
  recoverDuplicates(out);
  const recovered = [...recoveredGroups(out, "workouts"), ...recoveredGroups(out, "meals")];
  if (recovered.length) {
    if (recovered.some((group) => !choices.has(group.key))) {
      const error = Error("同一次记录有不同内容，请核对后再同步。");
      error.recordConflicts = recovered;
      throw error;
    }
    confirmRecovered(out, recovered, choices, now);
  }
  const conflicts = workoutDuplicates(out);
  if (conflicts.some((c) => !choices.has(c.key))) {
    const e = Error("同一项训练安排有多条完成记录，请核对后再同步。两边资料都未改动。");
    e.workoutConflicts = conflicts;
    throw e;
  }
  for (const group of conflicts) {
    const choice = choices.get(group.key);
    resolveWorkoutDuplicates(out, group, choice, now);
  }
  // Interactive sync asks before discarding different measurements. Identical
  // readings keep the newest and leave the other recoverable.
  const byDate = new Map();
  for (const w of out.weights) {
    if (!byDate.has(w.date)) byDate.set(w.date, []);
    byDate.get(w.date).push(w);
  }
  for (const [date, records] of byDate) {
    if (records.length < 2) continue;
    records.sort((a, b) => stampOf(b).localeCompare(stampOf(a)));
    let keep = records[0];
    if (reviewWeights && records.some((w) => w.value !== keep.value)) {
      const k = JSON.stringify(["day", date, records.map((w) => [w.id, w.value, stampOf(w)])]);
      const selected = records.find((w) => w.id === choices.get(k));
      if (!selected)
        decisions.push({
          key: k,
          kind: "weights",
          id: date,
          byDate: true,
          options: records.map((w) => ({ value: w.id, record: w })),
        });
      else keep = selected;
    }
    for (const w of records)
      if (w !== keep) {
        out.weights = out.weights.filter((x) => x !== w);
        out.deletedRecords.push({
          kind: "weights",
          record: w,
          deletedAt: nextChangeTime(now, stampOf(w)),
        });
      }
  }
  // Count only records that survive duplicate resolution and review.
  for (const kind of SYNC_LISTS) {
    const existing = new Set((local[kind] || []).map((r) => r.id));
    for (const row of out[kind]) if (!existing.delete(row.id)) counts.added++;
    counts.removed += existing.size;
  }
  const ourStamps = out.syncStamps || {},
    theirStamps = theirs.syncStamps || {};
  const newer = (k) => (theirStamps[k] || "") > (ourStamps[k] || "");
  for (const kind of recipeLists) {
    const mine = new Set(out[kind]),
      other = new Set(theirs[kind]);
    out[kind] = [];
    for (const id of new Set([...mine, ...other])) {
      const stamp = key(kind, id);
      // An old profile has no evidence an absent recipe was ever removed.
      // Union legacy lists. On equal, explicit change times a removal wins.
      const keep =
        !ourStamps[stamp] && !theirStamps[stamp]
          ? mine.has(id) || other.has(id)
          : ourStamps[stamp] === theirStamps[stamp]
            ? mine.has(id) && other.has(id)
            : newer(stamp)
              ? other.has(id)
              : mine.has(id);
      if (keep) out[kind].push(id);
      if (keep !== mine.has(id)) counts[keep ? "added" : "removed"]++;
    }
  }
  const fromThem = new Set();
  for (const field of Object.keys(profileFields)) {
    const tag = key("profile", field),
      mine = profileValue(out.profile, field),
      other = profileValue(theirs.profile, field),
      a = ourStamps[tag] || ourStamps.profile || "",
      b = theirStamps[tag] || theirStamps.profile || "";
    const decision = chooseEdit("profile", field, mine, other, a, b);
    if (decision ? !decision.mine : b > a) {
      if (mine !== other) counts.updated++;
      if (field in theirs.profile) out.profile[field] = theirs.profile[field];
      else delete out.profile[field];
    }
    // Older versions stamped the entire form. Remember which version each
    // individual field inherited before accepting any newer form stamp.
    if (a || b || decision) ourStamps[tag] = decision?.at || (b > a ? b : a);
  }
  for (const m of SYNC_MAPS) {
    out[m] ||= {};
    const their = theirs[m] || {};
    for (const k of new Set([...Object.keys(out[m]), ...Object.keys(their)])) {
      const stamp = m + ":" + k;
      const decision =
        k in out[m] &&
        k in their &&
        chooseEdit(m, k, out[m][k], their[k], ourStamps[stamp] || "", theirStamps[stamp] || "");
      if (decision) {
        if (!decision.mine) {
          out[m][k] = their[k];
          fromThem.add(stamp);
        }
        ourStamps[stamp] = decision.at;
        continue;
      }
      if (newer(stamp) || (!(k in out[m]) && !ourStamps[stamp] && k in their)) {
        if (k in their) out[m][k] = their[k];
        else delete out[m][k];
        fromThem.add(stamp);
      }
    }
  }
  const byPlan = new Map(
    out.workouts.filter((w) => w.planId && w.prescription).map((w) => [w.planId, w]),
  );
  for (const plan of out.plans) {
    const w = byPlan.get(plan.id);
    if (!w || (plan.revision || 0) !== (w.planRevision || 0)) continue;
    plan.done = workoutComplete(w);
    plan.progress = plan.done ? "complete" : "partial";
  }
  // Water is usually added in steps, so two devices adding 100 and 200 ml must
  // both count. Each side is compared with the amount in the computer's copy it
  // last took in (syncBase). A correction replaces the shared amount exactly
  // once. A later addition on the other copy contributes only its increment.
  const agreed = local.syncBase?.water || {},
    ourWater = local.water || {},
    theirWater = theirs.water || {};
  // Before syncBase existed, synchronized profiles stored totals and per-day
  // change stamps. Keep the keyed merge above on their first upgrade.
  const legacyTotals = !local.syncBase?.water && (local.lastSyncAt || remote.lastSyncAt);
  const waterDates = legacyTotals
    ? []
    : new Set([
        ...Object.keys(ourWater),
        ...Object.keys(theirWater),
        ...Object.keys(local.waterTotals || {}),
        ...Object.keys(theirs.waterTotals || {}),
      ]);
  for (const date of waterDates) {
    const was = agreed[date] || 0,
      mine = ourWater[date] || 0,
      other = theirWater[date] || 0;
    // The first upload in early versions did not mark either copy as synced.
    // An unchanged total with the same original stamp is one historical entry.
    if (
      !local.syncBase?.water &&
      !remote.syncBase?.water &&
      mine === other &&
      ourStamps["water:" + date] === theirStamps["water:" + date]
    )
      continue;
    const stamp = key("water", date),
      total = key("waterTotal", date);
    const ours = ourStamps[total] || (local.waterCorrected?.[date] && ourStamps[stamp]) || "",
      their = theirStamps[total] || (theirs.waterCorrected?.[date] && theirStamps[stamp]) || "";
    const mineTotal = local.waterTotals?.[date],
      otherTotal = theirs.waterTotals?.[date];
    if (their || ours) {
      ourStamps[total] = their > ours ? their : ours;
      if (their > ours) {
        out.waterTotals ||= {};
        if (otherTotal == null) delete out.waterTotals[date];
        else out.waterTotals[date] = otherTotal;
      }
    }
    // A reset to 250 followed by a 250 ml drink can look identical to the
    // original 500. Compare the corrections, not just the final readings.
    const correctedHere = !!local.waterCorrected?.[date],
      correctedThere = !!their && their !== (local.syncEdits?.[total]?.from ?? ours);
    let value = mine !== was ? mine : other;
    if ((mine !== was || correctedHere) && (other !== was || correctedThere)) {
      const sum = Math.max(0, mine + other - was);
      const twoTotals = correctedHere && correctedThere;
      const correction = correctedHere ? mine : other;
      const uncertain = correctedHere
        ? (theirStamps[stamp] || "") <= ours
        : correctedThere && (ourStamps[stamp] || "") <= their;
      if (twoTotals && mineTotal != null && mineTotal === otherTotal) {
        value = mine + other - mineTotal;
        if (out.syncEdits?.[total]) out.syncEdits[total].from = their;
      } else if (twoTotals && mine === other && (mineTotal == null || otherTotal == null))
        value = mine;
      else if (reviewWater && (twoTotals || uncertain)) {
        const choiceKey = JSON.stringify([
          total,
          was,
          mine,
          other,
          ourStamps[stamp],
          theirStamps[stamp],
          mineTotal,
          otherTotal,
        ]);
        const options = [
          { value: "local", label: "本机 " + waterReading(mine, correctedHere && mineTotal) },
          {
            value: "remote",
            label: "同步副本 " + waterReading(other, correctedThere && otherTotal),
          },
        ];
        if (!twoTotals && sum !== mine && sum !== other)
          options.unshift({ value: "sum", label: "在更正总量上另计新增饮水，共 " + sum + " 毫升" });
        const choice = choices.get(choiceKey);
        if (!options.some((o) => o.value === choice))
          decisions.push({
            key: choiceKey,
            kind: "water",
            title: date + " 饮水 · 上次 " + was + " 毫升",
            options,
          });
        else {
          value = choice === "sum" ? sum : choice === "local" ? mine : other;
          const at = nextChangeTime(now, ourStamps[stamp] || "", theirStamps[stamp] || "");
          ourStamps[stamp] = ourStamps[total] = at;
          out.waterCorrected = { ...out.waterCorrected, [date]: at };
          out.waterTotals = { ...out.waterTotals, [date]: value };
          out.syncEdits = { ...out.syncEdits, [total]: { from: their, at } };
        }
      } else if (twoTotals) value = their > ours ? other : mine;
      else value = uncertain ? correction : sum;
    }
    if (value) out.water[date] = value;
    else delete out.water[date];
  }
  if (decisions.length) {
    const error = Error("两端对同一项有不同记录，请选择要保留的内容。两边资料都未改动。");
    error.recordConflicts = decisions;
    throw error;
  }
  const theirBatches = new Map((theirs.batches || []).map((b) => [b.id, b])),
    ourBatches = new Map((local.batches || []).map((b) => [b.id, b]));
  for (const b of out.batches) {
    const ours = ourBatches.get(b.id),
      theirs = theirBatches.get(b.id);
    Object.assign(
      b,
      batchReservations(ours || b, family, {
        owner: out.profileId,
        incoming: theirs,
      }),
    );
    supplementSharedBatch(b, ours);
    supplementSharedBatch(b, theirs);
    supplementSharedBatch(
      b,
      family.find((p) => p.profileId === b.ownerId)?.batches?.find((x) => x.id === b.id),
    );
    // Carry existing over-allocations for manual review, but never create or
    // increase one by combining otherwise valid edits from two devices.
    const total = batchReviewTotal(b, [out]);
    if (
      total &&
      total <=
        Math.max(batchReviewTotal(ours, [local, ...family]), batchReviewTotal(theirs, [remote])) +
          PORTION_TOLERANCE
    )
      b.reviewTotal = total;
    else delete b.reviewTotal;
  }
  // A "complete" mark covers the diary that device saw. If the merged diary for
  // that day differs from it, ask for the day to be confirmed again.
  for (const [date, mark] of Object.entries(out.completeness))
    if (mark === "complete") {
      const seen = fromThem.has("completeness:" + date) ? remote : local;
      if (dayRecords(seen, date) !== dayRecords(out, date)) out.completeness[date] = "review";
    }
  for (const v of SYNC_VALUES) if (newer(v) && v in theirs) out[v] = theirs[v];
  for (const id of Object.keys(out.shoppingServings)) {
    if (!out.shopping.includes(id)) delete out.shoppingServings[id];
    else if (local.shoppingServings?.[id] !== out.shoppingServings[id]) counts.updated++;
  }
  // Device-only settings stay as they are on this device.
  out.settings = { ...out.settings, cloudAI: false, sync: false };
  const stamps = { ...ourStamps };
  for (const [k, at] of Object.entries(theirStamps)) if (!(stamps[k] >= at)) stamps[k] = at;
  out.syncStamps = stamps;
  out.syncTombstones = [...tombs.values()];
  if ((theirs.lastBackupAt || "") > (out.lastBackupAt || ""))
    out.lastBackupAt = theirs.lastBackupAt;
  // What this device has now taken in from the computer's copy. It moves on to
  // the merged amounts only once the upload is confirmed (markSynced).
  out.syncBase = { water: { ...(theirs.water || {}) } };
  out.syncReceivedAt = now;
  validateProfileRecords(out);
  return { state: out, counts, holdReports };
}

// After the computer confirmed it stored `water` for this profile: that copy is
// now what both sides start from, and earlier total corrections are settled.
export function markSynced(p, water = p.water, now = new Date().toISOString()) {
  p.lastSyncAt = now;
  delete p.syncReceivedAt;
  p.syncBase = { water: { ...(water || {}) } };
  delete p.waterCorrected;
  return p;
}

// A correction has its own identity. Adding water updates the day's timestamp
// but does not change which total was corrected.
export function waterCorrectionStamps(profile) {
  return Object.fromEntries(
    Object.entries(profile.waterCorrected || {}).map(([day, marker]) => [
      day,
      marker === true ? profile.syncStamps?.["water:" + day] || "" : marker,
    ]),
  );
}

// A relay receipt names the exact upload it committed, even when another
// device has since written a newer version. Keep later local corrections.
export function acknowledgeUpload(profile, receipt) {
  const sent = profile.syncPendingUploads?.find((attempt) => attempt.id === receipt);
  if (!sent) return;
  const outstanding = Object.entries(waterCorrectionStamps(profile)).filter(
    ([day, marker]) => sent.corrections[day] !== marker,
  );
  markSynced(profile, sent.water);
  for (const [k, at] of Object.entries(sent.edits || {})) {
    const edit = profile.syncEdits?.[k];
    if (!edit) continue;
    if (edit.at === at) delete profile.syncEdits[k];
    else edit.from = at;
  }
  if (profile.syncEdits && !Object.keys(profile.syncEdits).length) delete profile.syncEdits;
  if (outstanding.length) profile.waterCorrected = Object.fromEntries(outstanding);
  delete profile.syncPendingUploads;
}
