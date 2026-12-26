// Record-level merge for LAN sync between two copies of the same profile.
//
// Every local save stamps what changed (stampChanges): records get `syncAt`,
// keyed values (water, moods, …) and whole values (profile, settings, …) get an
// entry in `syncStamps`, and records that disappear without a recoverable copy
// (for example a permanently deleted report) leave a tombstone. Merging then
// keeps, for each record or value, the side changed most recently. Soft-deleted
// records stay recoverable on both devices.
import { validateProfileRecords } from "./validate-profile.js";
import { batchReservations } from "./batch-portions.js";

export const SYNC_LISTS = [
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
  "ingredientChecks",
];
export const SYNC_VALUES = [
  "profile",
  "settings",
  "saved",
  "shopping",
  "sharedRecipes",
  "recordingMode",
];
// Snapshots never change after a record is made, so comparing without them is
// enough and much cheaper on long diaries.
const sig = (v) =>
  JSON.stringify(v, (k, x) => (k === "snapshot" || k === "syncAt" ? undefined : x)) ?? "";
const key = (kind, id) => kind + ":" + id;

function stampProfile(prev, next, now) {
  if (!prev || !next || prev === next) return;
  // A merge sets its own stamps; do not restamp what it took from the other device.
  if (prev.lastSyncAt !== next.lastSyncAt) return;
  const stamps = { ...(next.syncStamps || {}) },
    tombstones = [...(next.syncTombstones || [])];
  let changed = false;
  const bury = (kind, id) => {
    if (!tombstones.some((t) => t.kind === kind && t.id === id)) {
      tombstones.push({ kind, id, at: now });
      changed = true;
    }
  };
  const softDeleted = new Set((next.deletedRecords || []).map((d) => key(d.kind, d.record?.id)));
  for (const kind of SYNC_LISTS) {
    const before = new Map((prev[kind] || []).map((r) => [r.id, r]));
    for (const r of next[kind] || []) {
      const old = before.get(r.id);
      before.delete(r.id);
      if (old === r) continue;
      if (!old || sig(old) !== sig(r)) r.syncAt = now;
    }
    for (const id of before.keys()) if (!softDeleted.has(key(kind, id))) bury(kind, id);
  }
  const live = new Set(SYNC_LISTS.flatMap((k) => (next[k] || []).map((r) => key(k, r.id))));
  for (const d of prev.deletedRecords || []) {
    const k = key(d.kind, d.record?.id);
    if (!softDeleted.has(k) && !live.has(k)) bury(d.kind, d.record?.id);
  }
  for (const m of SYNC_MAPS) {
    const a = prev[m] || {},
      b = next[m] || {};
    if (a === b) continue;
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)]))
      if (sig(a[k]) !== sig(b[k])) {
        stamps[m + ":" + k] = now;
        changed = true;
      }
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
const stampOf = (r) =>
  r?.syncAt || r?.updatedAt || r?.corrections?.at(-1)?.changedAt || r?.createdAt || "";
const datedSort = (list) =>
  list.every((r) => typeof r.date === "string")
    ? list.sort((a, b) => a.date.localeCompare(b.date))
    : list;

// Returns the merged profile and counts; neither input is changed. Throws when
// the result would not be a valid profile, so nothing is saved.
export function mergeProfiles(local, remote, now = new Date().toISOString(), family = []) {
  if (local.profileId !== remote.profileId) throw Error("不是同一个档案，不能合并");
  const out = structuredClone(local),
    theirs = structuredClone(remote);
  const counts = { added: 0, updated: 0, removed: 0 };
  const tombs = new Map();
  for (const t of [...(out.syncTombstones || []), ...(theirs.syncTombstones || [])]) {
    const k = key(t.kind, t.id);
    if (!tombs.has(k) || tombs.get(k).at < t.at) tombs.set(k, t);
  }
  const deleted = (s) =>
    new Map((s.deletedRecords || []).map((d) => [key(d.kind, d.record?.id), d]));
  const ourDeleted = deleted(out),
    theirDeleted = deleted(theirs);
  const keptDeleted = (out.deletedRecords || []).filter((d) => !SYNC_LISTS.includes(d.kind));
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
      const best = options.reduce((a, b) => (b.at > a.at ? b : a));
      if (best.live) {
        list.push(best.live);
        if (!ours.has(id)) counts.added++;
        else if (!best.mine && sig(best.live) !== sig(ours.get(id))) counts.updated++;
      } else {
        if (best.gone) mergedDeleted.push(best.gone);
        if (ours.has(id)) counts.removed++;
      }
    }
    // Local order first, then new records; dated lists stay in date order.
    const order = new Map([...ours.keys(), ...their.keys()].map((id, i) => [id, i]));
    out[kind] = datedSort(list.sort((a, b) => order.get(a.id) - order.get(b.id)));
  }
  out.deletedRecords = [...keptDeleted, ...mergedDeleted];
  // Two devices can each record a weight for the same day; keep the newer one
  // and move the other to recoverable deleted records.
  const byDate = new Map();
  for (const w of [...out.weights].sort((a, b) => stampOf(b).localeCompare(stampOf(a))))
    if (byDate.has(w.date)) {
      out.weights = out.weights.filter((x) => x !== w);
      out.deletedRecords.push({ kind: "weights", record: w, deletedAt: now });
    } else byDate.set(w.date, w);
  const ourStamps = out.syncStamps || {},
    theirStamps = theirs.syncStamps || {};
  const newer = (k) => (theirStamps[k] || "") > (ourStamps[k] || "");
  const fromThem = new Set();
  for (const m of SYNC_MAPS) {
    out[m] ||= {};
    const their = theirs[m] || {};
    for (const k of new Set([...Object.keys(out[m]), ...Object.keys(their)])) {
      const stamp = m + ":" + k;
      if (newer(stamp) || (!(k in out[m]) && !ourStamps[stamp] && k in their)) {
        if (k in their) out[m][k] = their[k];
        else delete out[m][k];
        fromThem.add(stamp);
      }
    }
  }
  // Water is usually added in steps, so two devices adding 100 and 200 ml must
  // both count. Each side is compared with the amount in the computer's copy it
  // last took in (syncBase): both changes are kept. A day whose total was
  // corrected on either side since then is not added up; the newer entry wins.
  const agreed = local.syncBase?.water || {},
    ourWater = local.water || {},
    theirWater = theirs.water || {},
    corrected = { ...(theirs.waterCorrected || {}), ...(local.waterCorrected || {}) };
  // Before syncBase existed, synchronized profiles stored totals and per-day
  // change stamps. Keep the keyed merge above on their first upgrade.
  const legacyTotals = !local.syncBase?.water && (local.lastSyncAt || remote.lastSyncAt);
  const waterDates = legacyTotals
    ? []
    : new Set([...Object.keys(ourWater), ...Object.keys(theirWater)]);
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
    const value =
      mine !== was && other !== was
        ? corrected[date]
          ? newer("water:" + date)
            ? other
            : mine
          : Math.max(0, mine + other - was)
        : mine !== was
          ? mine
          : other;
    if (value) out.water[date] = value;
    else delete out.water[date];
  }
  const theirBatches = new Map((theirs.batches || []).map((b) => [b.id, b])),
    ourBatches = new Map((local.batches || []).map((b) => [b.id, b]));
  for (const b of out.batches) {
    Object.assign(
      b,
      batchReservations(ourBatches.get(b.id) || b, family, {
        owner: out.profileId,
        incoming: theirBatches.get(b.id),
      }),
    );
  }
  // A "complete" mark covers the diary that device saw. If the merged diary for
  // that day differs from it, ask for the day to be confirmed again.
  for (const [date, mark] of Object.entries(out.completeness))
    if (mark === "complete") {
      const seen = fromThem.has("completeness:" + date) ? remote : local;
      if (dayRecords(seen, date) !== dayRecords(out, date)) out.completeness[date] = "review";
    }
  for (const v of SYNC_VALUES) if (newer(v) && v in theirs) out[v] = theirs[v];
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
  out.lastSyncAt = now;
  validateProfileRecords(out);
  const reportIds = new Set(out.reports.map((r) => r.id));
  if (out.indicators.some((i) => !reportIds.has(i.reportId)))
    throw Error("两边的报告与指标对应不上，未合并；两台设备的资料都没有改动");
  return { state: out, counts };
}

// After the computer confirmed it stored `water` for this profile: that copy is
// now what both sides start from, and earlier total corrections are settled.
export function markSynced(p, water = p.water, now = new Date().toISOString()) {
  p.lastSyncAt = now;
  p.syncBase = { water: { ...(water || {}) } };
  delete p.waterCorrected;
  return p;
}

// A relay receipt names the exact upload it committed, even when another
// device has since written a newer version. Keep later local corrections.
export function acknowledgeUpload(profile, receipt) {
  const sent = profile.syncPendingUploads?.find((attempt) => attempt.id === receipt);
  if (!sent) return;
  const outstanding = Object.entries(profile.waterCorrected || {}).filter(
    ([day]) => sent.corrections[day] !== (profile.syncStamps?.["water:" + day] || ""),
  );
  markSynced(profile, sent.water);
  if (outstanding.length) profile.waterCorrected = Object.fromEntries(outstanding);
  delete profile.syncPendingUploads;
}
