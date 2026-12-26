import test from "node:test";
import assert from "node:assert/strict";
import {
  asNewProfile,
  backupSnapshot,
  migrateState,
  packState,
  unpackState,
  validateBackup,
} from "../src/storage-core.js";
import { buildBackupFile, buildVolumes, readVolumes } from "../src/backup-file.js";
import { markSynced, mergeProfiles } from "../src/sync-merge.js";
import { restoreRecord, removeRecord } from "../src/record-history.js";
import foods from "../src/foods.json" with { type: "json" };

const date = "2026-12-25",
  later = "2026-12-26T12:00:00.000Z";
const base = () =>
  migrateState({ version: 2, profileId: "shared", profile: { name: "小雨" }, meals: [] });
const backup = (state) => ({ format: "youdu-backup", version: 2, state, files: [] });
const restore = (s) => asNewProfile(backup(s), "other", () => "new-pot").state;
const active = {
  id: "session",
  title: "居家",
  date,
  checked: ["chair-0"],
  startedAt: 1000,
  pausedAt: 61000,
  prescription: [{ exerciseId: "chair", sets: 2, reps: 10 }],
};
function training(n) {
  return {
    id: "session",
    title: "居家",
    date,
    duration: n,
    sets: n,
    prescription: active.prescription,
    completedSets: Array.from({ length: n }, (_, i) => ({
      exerciseId: "chair",
      set: i + 1,
      reps: 10,
      key: "chair-" + i,
    })),
    syncAt: date + "T12:00:0" + (3 - n) + ".000Z",
  };
}
const meal = (id, grams = 100) => ({
  id,
  date,
  meal: "早餐",
  title: "鸡蛋",
  pendingOriginal: { id: "source", date, title: "鸡蛋", meal: "早餐", amountText: "100 克" },
  items: [{ foodId: "egg", grams, snapshot: foods.find((f) => f.id === "egg") }],
});
test("an old duplicate session keeps both histories and counts once through export, restore and sync", async () => {
  const old = base(),
    good = training(2),
    stale = training(1);
  stale.corrections = [{ before: { ...stale, duration: 5 }, changedAt: later }];
  Object.assign(old, { workouts: [good, stale], activeWorkout: active });
  const fromStore = migrateState(unpackState(packState(old)));
  assert.deepEqual(
    fromStore.workouts.map((w) => w.sets),
    [2],
  );
  assert.ok(!fromStore.activeWorkout);
  const copy = fromStore.deletedRecords[0].record;
  assert.notEqual(copy.id, good.id);
  assert.equal(copy.corrections[0].before.id, copy.id);
  assert.equal(copy.corrections[0].before.duration, 5);
  assert.equal(old.workouts.length, 2);
  const file = await buildBackupFile(old);
  const json = JSON.parse(await file.text());
  assert.equal(json.state.workouts.length, 1);
  const volumes = await buildVolumes(old, null, { setId: "parts", partSize: 512 });
  for (const state of [
    restore(old),
    restore(json.state),
    restore((await readVolumes(volumes.reverse())).state),
  ]) {
    assert.equal(state.workouts[0].sets, 2);
    assert.equal(state.deletedRecords[0].record.sets, 1);
    assert.equal(state.deletedRecords[0].record.ownerId, "other");
  }
});
test("one pending item checked twice counts once through repeated merges without coalescing real seconds", () => {
  const a = base(),
    b = base(),
    extra = meal("second");
  delete extra.pendingOriginal;
  a.meals.push(meal("a"), extra);
  b.meals.push(meal("b"));
  a.completeness[date] = "complete";
  const first = mergeProfiles(a, b, later).state;
  assert.equal(first.meals.length, 2);
  assert.equal(first.meals.filter((m) => m.pendingOriginal).length, 1);
  const next = mergeProfiles(b, first, later).state;
  assert.deepEqual(next.meals.map((m) => m.id).sort(), first.meals.map((m) => m.id).sort());
  assert.equal(restore(next).meals.length, 2);
  const old = { ...a, meals: [...a.meals, ...b.meals] };
  const migrated = migrateState(old);
  assert.equal(migrated.completeness[date], "review");
  const alt = migrated.deletedRecords[0].record;
  assert.throws(() => restoreRecord(migrated, "meals", alt.id), /核对|重复/);
  removeRecord(migrated, "meals", migrated.meals.find((m) => m.pendingOriginal).id);
  restoreRecord(migrated, "meals", alt.id);
  assert.equal(restore(migrated).meals.length, 2);
});
test("different answers for the same pending intake require review and never consume a batch twice", () => {
  const a = base(),
    b = base();
  for (const [s, id, g] of [
    [a, "mine", 100],
    [b, "their", 80],
  ]) {
    s.batches.push({
      id: "pot",
      date,
      servings: 1,
      cookedGrams: 120,
      items: meal("test", 120).items,
    });
    s.meals.push({ ...meal(id, g), batchId: "pot", batchPortions: g / 120, batchUnit: "g" });
  }
  let group;
  assert.throws(
    () => mergeProfiles(a, b, later),
    (e) => {
      group = e.recordConflicts?.[0];
      return group?.kind === "meals" && group.options.length === 2;
    },
  );
  const choose = new Map([[group.key, "their"]]);
  const selected = mergeProfiles(a, b, later, [], choose).state;
  assert.deepEqual(
    selected.meals.map((m) => m.id),
    ["their"],
  );
  assert.equal(selected.deletedRecords[0].record.id, "mine");
  const retry = mergeProfiles(a, selected, later).state;
  assert.equal(retry.meals[0].items[0].grams, 80);
  const imported = restore({ ...a, meals: [...a.meals, ...b.meals] });
  assert.equal(imported.meals.length, 1);
  assert.equal(imported.deletedRecords[0].record.batchId, "new-pot");
  assert.equal(validateBackup(backup(retry)).state.meals.length, 1);
});
test("a finished workout supersedes its own stale timer but other local timers are preserved", () => {
  const local = base(),
    other = base();
  local.activeWorkout = active;
  other.workouts.push(training(2));
  assert.ok(!mergeProfiles(local, other, later).state.activeWorkout);
  local.activeWorkout = { ...active, id: "today" };
  assert.equal(mergeProfiles(local, other, later).state.activeWorkout.id, "today");
  assert.equal(restore(local).activeWorkout.id, "today");
  assert.equal(backupSnapshot(local).activeWorkout.id, "today");
  assert.ok(!mergeProfiles(markSynced(base()), local, later).state.activeWorkout);
});

test("old copies on separate devices need one decision, then the choice survives stale peers and restoration", () => {
  const a = base(),
    b = base();
  a.workouts.push(training(2));
  b.workouts.push(training(1));
  let group;
  assert.throws(
    () => mergeProfiles(a, b, later),
    (e) => {
      group = e.recordConflicts?.[0];
      return group?.kind === "workouts";
    },
  );
  for (const { value, record } of group.options) {
    const selected = mergeProfiles(a, b, later, [], new Map([[group.key, value]])).state;
    const synced = mergeProfiles(b, selected, later).state;
    assert.deepEqual(
      synced.workouts.map((w) => w.sets),
      [record.sets],
    );
    assert.equal(synced.deletedRecords.length, 1);
    const s = restore(synced),
      oldId = s.workouts[0].id,
      altId = s.deletedRecords[0].record.id;
    removeRecord(s, "workouts", oldId);
    restoreRecord(s, "workouts", altId);
    assert.throws(() => restoreRecord(s, "workouts", oldId), /重复/);
    assert.equal(restore(s).workouts.length, 1);
  }
});
test("keeping two independent sessions on one plan never asks again when the second session is detached", () => {
  const a = base(),
    b = base();
  for (const [s, id] of [
    [a, "one"],
    [b, "two"],
  ]) {
    s.plans.push({ id: "plan", date, title: "在家训练", time: "10:00", type: "workout" });
    s.workouts.push({ ...training(2), id, planId: "plan" });
  }
  let key;
  assert.throws(
    () => mergeProfiles(a, b, later),
    (e) => {
      key = e.workoutConflicts?.[0].key;
      return !!key;
    },
  );
  const both = mergeProfiles(a, b, later, [], new Map([[key, "all"]])).state;
  const synced = mergeProfiles(b, both, later).state;
  assert.equal(synced.workouts.length, 2);
  assert.equal(synced.workouts.filter((w) => w.planId).length, 1);
});
