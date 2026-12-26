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
