import test from "node:test";
import assert from "node:assert/strict";
import { migrateState, backupSnapshot, asNewProfile } from "../src/storage-core.js";
import { mergeProfiles, stampChanges } from "../src/sync-merge.js";
import {
  removeRecord,
  restoreRecord,
  reviseRecord,
  undoRecordCorrection,
} from "../src/record-history.js";
import { sessionElapsed, pauseSession, resumeSession, followPhase } from "../src/follow-clock.js";
import { weeklyReport } from "../src/weekly-report.js";
import { activityLink, freeActivityPlans } from "../src/workflows.js";

const day = "2025-01-06",
  next = "2025-01-07";
const plan = {
  id: "p",
  title: "晚饭后快走",
  type: "workout",
  templateId: "free",
  date: day,
  time: "19:00",
};
const walk = {
  id: "a",
  title: "散步",
  date: day,
  planId: "p",
  duration: 25,
  sets: 0,
  source: "手动记录",
};
const fresh = () =>
  migrateState({
    version: 2,
    profileId: "p1",
    profile: { name: "小李" },
    meals: [],
    plans: [plan],
  });
const restore = (s) =>
  asNewProfile(
    { format: "youdu-backup", version: 2, state: backupSnapshot(s), files: [] },
    "new",
    () => "new-id",
  ).state;

test("manual walks on an old plan stay separate after rescheduling, recovery and sync", () => {
  const s = fresh();
  Object.assign(s.plans[0], { date: next, revision: 1, done: true });
  s.workouts.push({ ...walk });
  reviseRecord(s, "workouts", "a", { duration: 26 });
  const fixed = restore(s);
  assert.equal(fixed.workouts[0].planId, null);
  assert.equal(fixed.plans[0].done, false);
  assert.equal(fixed.workouts[0].formerPlanId, "p");
  undoRecordCorrection(fixed, "workouts", "a");
  assert.equal(fixed.workouts[0].duration, 25);
  assert.equal(fixed.workouts[0].planId, null);
  const oldDeleted = structuredClone(s);
  removeRecord(oldDeleted, "workouts", "a");
  assert.throws(() => restoreRecord(oldDeleted, "workouts", "a"), /改期/);
  restoreRecord(oldDeleted, "workouts", "a", { detachPlan: true });
  assert.equal(oldDeleted.workouts[0].planId, null);
  assert.equal(oldDeleted.workouts[0].date, day);
  assert.equal(oldDeleted.workouts[0].duration, 26);
  s.workouts.push({ ...walk, id: "b", date: next, duration: 30 });
  const old = structuredClone(s);
  const value = restore(s);
  old.profileId = value.profileId;
  for (const [a, b] of [
    [old, value],
    [value, old],
  ]) {
    const merged = mergeProfiles(a, backupSnapshot(b)).state;
    const again = mergeProfiles(b, backupSnapshot(merged)).state;
    assert.deepEqual(
      again.workouts.map((w) => w.planId),
      [null, "p"],
    );
    assert.equal(again.plans[0].done, true);
    assert.deepEqual(
      again.workouts.map((w) => w.duration),
      [26, 30],
    );
    assert.equal(weeklyReport(again, day, next).week.minutes, 56);
  }
});
test("a late walk keeps the original planned day, undoing a new link reopens its plan", () => {
  const s = fresh();
  s.workouts.push({ ...walk, date: next });
  assert.equal(restore(s).workouts[0].planId, "p");
  Object.assign(s.workouts[0], { planDate: day, planRevision: 0 });
  removeRecord(s, "workouts", "a");
  restoreRecord(s, "workouts", "a");
  assert.equal(restore(s).workouts[0].planId, "p");
  const changed = fresh();
  changed.plans[0].time = "21:00";
  changed.plans[0].revision = 1;
  const merged = mergeProfiles(s, changed).state;
  assert.equal(merged.workouts[0].planId, null);
  assert.equal(merged.workouts[0].date, next);
  const unlinked = fresh();
  unlinked.workouts.push({ ...walk, planId: null });
  const linked = structuredClone(unlinked);
  reviseRecord(linked, "workouts", "a", { planId: "p", planDate: day, planRevision: 0 });
  stampChanges(unlinked, linked, "T1");
  const received = mergeProfiles(unlinked, backupSnapshot(linked)).state;
  assert.equal(received.plans[0].done, true);
  const corrected = structuredClone(received);
  undoRecordCorrection(corrected, "workouts", "a");
  stampChanges(received, corrected, "T2");
  assert.equal(corrected.plans[0].done, false);
  const again = mergeProfiles(received, backupSnapshot(corrected)).state;
  assert.equal(again.plans[0].done, false);
  assert.equal(again.workouts.length, 1);
});
test("quick logging and linking only offer unclaimed free activities on the chosen date", () => {
  const s = fresh();
  s.plans.push(
    { ...plan, id: "skipped", skipped: true },
    { ...plan, id: "done", done: true },
    { ...plan, id: "later", date: next },
    { ...plan, id: "guided", templateId: "home-basic" },
  );
  assert.deepEqual(
    freeActivityPlans(s, day).map((p) => p.id),
    ["p"],
  );
  for (const id of ["skipped", "done", "later", "guided"])
    assert.throws(() => activityLink(s, id, day), /核对/);
  const linked = { ...walk, date: next, ...activityLink(s, "p", next, day) };
  assert.equal(linked.planDate, day);
  assert.equal(linked.planRevision, 0);
  s.workouts.push(linked);
  assert.throws(() => activityLink(s, "p", day), /核对/);
  assert.equal(restore(s).workouts[0].planId, "p");
});
test("a late timer callback or reload pauses at the final set without marking any sets", () => {
  const run = {
    startedAt: 11000,
    work: 20,
    rest: 15,
    queue: [{ key: "chair-0" }, { key: "chair-1" }],
  };
  const session = { startedAt: 1000, follow: run, checked: [] };
  pauseSession(session, 21000);
  resumeSession(session, 51000);
  assert.equal(followPhase(run, 100999).kind, "work");
  assert.equal(followPhase(run, 101000).kind, "done");
  assert.equal(sessionElapsed(session, 401000), 70000);
  pauseSession(session, 401000);
  assert.equal(session.pausedAt, 101000);
  assert.equal(run.pausedAt, 101000);
  assert.deepEqual(session.checked, []);
  resumeSession(session, 501000);
  assert.equal(sessionElapsed(session, 561000), 130000);
  assert.equal(session.follow, undefined);
  assert.deepEqual(session.checked, []);
});
