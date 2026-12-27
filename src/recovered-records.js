import { invalidateMeals, removeRecord, restoreRecord } from "./record-history.js";
import { recoverWorkoutLinks, updateWorkoutPlan } from "./workflows.js";

export const stampOf = (r) =>
  r?.syncAt || r?.updatedAt || r?.corrections?.at(-1)?.changedAt || r?.createdAt || "";
export const nextChangeTime = (now, ...prior) => {
  const last = prior.sort().at(-1);
  if (!last || last < now) return now;
  const ms = Date.parse(last);
  return Number.isFinite(ms) ? new Date(ms + 1).toISOString() : now;
};

// Only answers to one pending entry (not two meals with the same food) and
// copies of one session have an identity in common. Keep all original snapshots.
function details(kind, r) {
  return JSON.stringify(
    kind === "workouts"
      ? [r.date, r.title, r.duration, r.sets, r.completedSets, r.prescription]
      : [
          r.date,
          r.meal,
          r.title,
          r.recipeId,
          r.batchId,
          r.batchPortions,
          r.items?.map((i) => [
            i.foodId,
            i.grams,
            i.revision,
            i.snapshot?.revision,
            i.snapshot?.basisUnit,
            i.snapshot?.nutrients,
          ]),
        ],
  );
}

// Old clients could independently finish the very same timer. Unlike a
// later correction, neither of these original results has a revision history.
export function separateFinishes(a, b) {
  return (
    a.completedSets &&
    b.completedSets &&
    !a.updatedAt &&
    !b.updatedAt &&
    !a.corrections &&
    !b.corrections &&
    details("workouts", a) !== details("workouts", b)
  );
}

function separateCopies(s, kind) {
  const records = s[kind],
    bySource = new Map();
  for (const r of records) {
    const id = kind === "workouts" ? r.recoveredSession || r.id : r.pendingOriginal?.id;
    if (typeof id !== "string" || !id) continue;
    if (!bySource.has(id)) bySource.set(id, []);
    bySource.get(id).push(r);
  }
  const retired = new Set(),
    ids = new Set(records.map((r) => r.id));
  // A user may already have deleted one of the two same-ID workouts.
  const rename = (r) => {
    let i = 1;
    const original = r.id;
    r.recoveredSession ||= original;
    while (ids.has(original + "-copy-" + i)) i++;
    r.id = original + "-copy-" + i;
    ids.add(r.id);
    for (const c of r.corrections || [])
      if (c.before?.id === original) {
        c.before.id = r.id;
        c.before.recoveredSession = r.recoveredSession;
      }
  };
  if (kind === "workouts") {
    const deleted = s.deletedRecords.filter((d) => d.kind === kind);
    for (const d of deleted) ids.add(d.record.id);
    const seen = new Set(records.map((r) => r.id));
    for (const d of deleted) {
      if (seen.has(d.record.id)) {
        d.duplicateOf = d.record.id;
        rename(d.record);
      }
      seen.add(d.record.id);
    }
  }
  for (const rows of bySource.values()) {
    if (rows.length < 2) continue;
    // Stale sessions were often saved last. Prefer more completed sets while
    // awaiting review. The tie breaker is independent of the merge direction.
    rows.sort(
      (a, b) =>
        (kind === "workouts" ? b.sets - a.sets : 0) ||
        stampOf(b).localeCompare(stampOf(a)) ||
        a.id.localeCompare(b.id),
    );
    const [first, ...rest] = rows;
    const at = nextChangeTime("1970-01-01T00:00:00.000Z", ...rows.map(stampOf));
    if (kind === "workouts") {
      first.syncAt = at;
      if (first.planId)
        updateWorkoutPlan(
          { ...s, workouts: [first] },
          s.plans.find((p) => p.id === first.planId),
        );
    } else invalidateMeals(s, first.date);
    const value = details(kind, first),
      used = new Set([first.id]);
    for (const r of rest) {
      if (kind === "workouts") {
        if (used.has(r.id)) rename(r);
        used.add(r.id);
      } else invalidateMeals(s, r.date);
      retired.add(r);
      s.deletedRecords.push({
        kind,
        record: r,
        deletedAt: at,
        duplicateOf: first.id,
        needsReview: details(kind, r) !== value,
      });
    }
  }
  if (retired.size) s[kind] = records.filter((r) => !retired.has(r));
}

// Run on private working copies, including old backups, before building ID
// maps or validating batch totals. A normal, unrelated paused session stays local.
export function recoverDuplicates(s) {
  recoverWorkoutLinks(s);
  separateCopies(s, "workouts");
  separateCopies(s, "meals");
  const active = s.activeWorkout?.id;
  if (
    active &&
    (s.workouts.some((w) => w.id === active) ||
      s.deletedRecords.some((d) => d.kind === "workouts" && d.record.id === active))
  )
    s.activeWorkout = null;
}

export function recoveredGroups(s, kind, compareId) {
  const pending = new Map();
  for (const d of s.deletedRecords) {
    if (d.kind !== kind || !d.duplicateOf) continue;
    if (compareId ? d.duplicateOf !== compareId : !d.needsReview) continue;
    if (!pending.has(d.duplicateOf)) pending.set(d.duplicateOf, []);
    pending.get(d.duplicateOf).push(d.record);
  }
  if (!pending.size) return [];
  const groups = [];
  for (const live of s[kind]) {
    const rest = pending.get(live.id);
    if (!rest) continue;
    const records = [live, ...rest];
    groups.push({
      kind,
      id: live.id,
      recovered: true,
      key: JSON.stringify([kind, records.map((r) => [r.id, stampOf(r), details(kind, r)])]),
      options: records.map((record) => ({ value: record.id, record })),
    });
  }
  return groups;
}

export function confirmRecovered(s, groups, choices, now = new Date().toISOString()) {
  for (const group of groups) {
    const { kind, id, options } = group,
      chosen = choices.get(group.key);
    if (!options.some((o) => o.value === chosen)) throw Error("记录有变化，请重新核对");
    const copies = s.deletedRecords.filter((d) => d.kind === kind && d.duplicateOf === id);
    const at = nextChangeTime(
      now,
      ...copies.map((d) => d.deletedAt),
      ...options.map((o) => stampOf(o.record)),
    );
    if (chosen !== id) {
      removeRecord(s, kind, id, at);
      s.deletedRecords.at(-1).duplicateOf = chosen;
      restoreRecord(s, kind, chosen);
    }
    for (const d of copies) {
      d.duplicateOf = chosen;
      d.deletedAt = at;
      delete d.needsReview;
    }
    s[kind].find((r) => r.id === chosen).syncAt = at;
  }
}
