import test from "node:test";
import assert from "node:assert/strict";
import {
  beginTraining,
  exerciseProgress,
  finishTraining,
  logPlannedTraining,
  repeatWorkout,
  toggleTrainingSet,
  trainingResult,
} from "../src/workflows.js";
import {
  removeRecord,
  restoreRecord,
  reviseRecord,
  undoRecordCorrection,
} from "../src/record-history.js";
import { backupSnapshot, migrateState, validateBackup } from "../src/storage-core.js";
import { localDate } from "../src/day-clock.js";
import { mergeProfiles } from "../src/sync-merge.js";
import { confirmRecovered, recoveredGroups } from "../src/recovered-records.js";

function fresh(date = localDate()) {
  const plan = {
    id: "planned",
    type: "workout",
    title: "坐站",
    date,
    time: "08:00",
    training: { minutes: 12, moves: [{ exerciseId: "chair", sets: 3, reps: 10 }] },
  };
  return migrateState({
    version: 2,
    profileId: "workout-test",
    profile: { name: "小林" },
    meals: [],
    plans: [plan],
  });
}
const backup = (state) =>
  validateBackup({
    format: "youdu-backup",
    version: 2,
    state: backupSnapshot(state),
    files: [],
  }).state;

test("actual reps survive a paused backup and a short set keeps the plan partial", () => {
  let s = fresh();
  beginTraining(s, s.plans[0], "session");
  for (let i = 0; i < 3; i++) toggleTrainingSet(s.activeWorkout, "chair-" + i);
  s.activeWorkout.actualReps = { "chair-1": 8 };
  const invalid = structuredClone(s);
  invalid.activeWorkout.actualReps["chair-1"] = 1.5;
  assert.throws(() => backup(invalid), /实际次数/);
  s = backup(s);
  finishTraining(s);
  const [w] = s.workouts;
  assert.deepEqual(
    w.completedSets.map((x) => x.reps),
    [10, 8, 10],
  );
  assert.equal(w.prescription[0].reps, 10);
  assert.equal(s.plans[0].progress, "partial");
  removeRecord(s, "workouts", w.id);
  restoreRecord(s, "workouts", w.id);
  assert.equal(s.plans[0].done, false);
  repeatWorkout(s, w.id, "repeat");
  assert.equal(s.plans[1].training.moves[0].reps, 10);
});

test("backfill, correct and undo on the same historical workout without changing the target", () => {
  const day = "2025-01-02";
  let s = fresh(day);
  const partial = { "chair-0": 10, "chair-1": 8 };
  logPlannedTraining(s, "planned", "logged", 7, partial);
  assert.throws(() => logPlannedTraining(s, "planned", "again", 7, partial), /已有训练/);
  const [w] = s.workouts;
  assert.equal(w.date, day);
  assert.equal(w.sets, 2);
  assert.equal(exerciseProgress(s.workouts).latest.get("chair").reps, 18);
  assert.equal(s.plans[0].progress, "partial");
  reviseRecord(s, "workouts", w.id, {
    duration: 15,
    ...trainingResult(w.prescription, ["chair-0", "chair-1", "chair-2"]),
  });
  assert.equal(s.plans[0].done, true);
  s = backup(s);
  undoRecordCorrection(s, "workouts", w.id);
  assert.equal(s.plans[0].progress, "partial");
  assert.equal(s.workouts.length, 1);
  assert.equal(s.workouts[0].duration, 7);
  assert.equal(s.workouts[0].targetMinutes, 12);
  assert.deepEqual(
    s.workouts[0].completedSets.map((x) => x.reps),
    [10, 8],
  );
});

test("a stale paused workout cannot finish again over a saved or deleted session", () => {
  const s = fresh();
  beginTraining(s, null, "same");
  toggleTrainingSet(s.activeWorkout, "chair-0");
  const stale = structuredClone(s.activeWorkout);
  toggleTrainingSet(s.activeWorkout, "chair-1");
  finishTraining(s);
  s.activeWorkout = stale;
  assert.throws(() => finishTraining(s), /已有记录/);
  assert.deepEqual(
    s.workouts.map((w) => w.sets),
    [2],
  );
  removeRecord(s, "workouts", "same");
  assert.throws(() => finishTraining(s), /已有记录/);
  assert.equal(s.workouts.length, 0);
});

test("an old completion cannot lock a rescheduled workout, including after backup and undo", () => {
  const old = fresh("2025-01-02");
  const reps = { "chair-0": 10, "chair-1": 10, "chair-2": 10 };
  logPlannedTraining(old, "planned", "old", 8, reps);
  reviseRecord(old, "workouts", "old", { duration: 15 });
  Object.assign(old.plans[0], { date: "2025-01-03", revision: 1 });
  assert.equal(old.plans[0].done, true);
  // A previous client could have deleted the stale result after the plan moved,
  // stamping the deletion with the new revision instead of the trained one.
  const deleted = structuredClone(old);
  removeRecord(deleted, "workouts", "old");
  assert.throws(() => restoreRecord(deleted, "workouts", "old"), /原安排已改期/);
  restoreRecord(deleted, "workouts", "old", { detachPlan: true });
  undoRecordCorrection(deleted, "workouts", "old");
  assert.equal(deleted.workouts[0].planId, null);
  assert.equal(deleted.plans[0].progress, "pending");
  let s = backup(old);
  assert.equal(s.plans[0].progress, "pending");
  assert.equal(s.plans[0].done, false);
  assert.deepEqual(s.workouts[0], {
    ...old.workouts[0],
    ownerId: old.profileId,
    formerPlanId: "planned",
    planId: null,
  });
  s = mergeProfiles(old, mergeProfiles(s, old).state).state;
  logPlannedTraining(s, "planned", "new", 7, { "chair-0": 10 });
  undoRecordCorrection(s, "workouts", "old");
  removeRecord(s, "workouts", "old");
  restoreRecord(s, "workouts", "old");
  s = backup(s);
  assert.equal(s.workouts[0].planId, null);
  assert.equal(s.workouts[0].duration, 8);
  assert.equal(s.workouts[0].date, "2025-01-02");
  assert.equal(s.workouts[1].planId, "planned");
  assert.equal(s.plans[0].progress, "partial");
});

test("a later finish of an older revision never rolls back a plan on the other device", () => {
  const a = fresh("2025-01-02"),
    b = fresh("2025-01-03");
  Object.assign(b.plans[0], { revision: 1, syncAt: "2025-01-02T09:00:00Z" });
  logPlannedTraining(a, "planned", "old", 8, { "chair-0": 10 });
  a.plans[0].syncAt = "2025-01-02T09:10:00Z";
  for (const [first, other] of [
    [a, b],
    [b, a],
  ]) {
    const s = mergeProfiles(first, other).state;
    assert.equal(s.plans[0].date, b.plans[0].date);
    assert.equal(s.plans[0].progress, "pending");
    assert.equal(s.workouts[0].planId, null);
    assert.equal(s.workouts[0].date, a.plans[0].date);
    assert.deepEqual(mergeProfiles(a, s).state.workouts, s.workouts);
  }
});

test("a paused workout keeps its original target after a same-day change and duplicate review", () => {
  const a = fresh(),
    b = fresh();
  beginTraining(a, a.plans[0], "session");
  toggleTrainingSet(a.activeWorkout, "chair-0");
  b.plans[0].training.moves[0].reps = 7;
  b.plans[0].revision = 1;
  const s = backup(mergeProfiles(a, b).state);
  assert.equal(s.activeWorkout.planId, null);
  assert.equal(s.activeWorkout.planRevision, 0);
  assert.equal(s.activeWorkout.prescription[0].reps, 10);
  finishTraining(s);
  assert.equal(s.workouts[0].formerPlanId, "planned");
  assert.equal(s.workouts[0].completedSets[0].reps, 10);
  const old = structuredClone(s);
  old.workouts = [8, 13].map((duration) => ({
    ...old.workouts[0],
    planId: "planned",
    duration,
  }));
  const recovered = backup(old);
  const [group] = recoveredGroups(recovered, "workouts");
  confirmRecovered(recovered, [group], new Map([[group.key, group.options[1].value]]));
  const synced = mergeProfiles(old, backup(recovered)).state;
  assert.equal(synced.workouts.length, 1);
  assert.equal(synced.workouts[0].planId, null);
  assert.equal(synced.workouts[0].duration, 13);
  assert.equal(synced.plans[0].progress, "pending");
  assert.deepEqual(recoveredGroups(synced, "workouts"), []);
});
