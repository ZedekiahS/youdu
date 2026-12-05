import test from "node:test";
import assert from "node:assert/strict";
import {
  proposeAdjustment,
  applyAdjustment,
  restoreAdjustment,
  beginTraining,
  finishTraining,
  remainingServings,
  portionItems,
  parseTrainingCommand,
  adjustmentStatus,
} from "../src/workflows.js";
import { localDate } from "../src/day-clock.js";
const fresh = () => ({
  settings: { ai: true, autoAdjust: true },
  profile: { constraints: "" },
  plans: [{ id: "p", templateId: "home-basic", minutes: 20, title: "示例训练" }],
  changes: [],
  workouts: [],
  activeWorkout: null,
  meals: [],
  batches: [],
});

test("only explicit training requests select an exact supported duration or pause", () => {
  const s = fresh();
  for (const [text, minutes] of [
    ["今天只有10分钟训练", 10],
    ["今天想练２０分钟", 20],
    ["今天想练三十分钟", 30],
  ]) {
    const command = parseTrainingCommand(text);
    assert.deepEqual(command, { minutes });
    const change = proposeAdjustment(s, { id: text, planId: "p", ...command });
    assert.equal(change.after.minutes, minutes);
    assert.equal(s.plans[0].minutes, minutes === 30 ? 20 : minutes);
  }
  assert.ok(parseTrainingCommand("今天不舒服，暂停调整").pauseReason);
  for (const text of [
    "训练改为15分钟",
    "今天想练130分钟",
    "今天想练20分钟吗",
    "今天想练20分钟？",
    "不想训练",
    "不要改成10分钟",
    "取消暂停调整",
    "今天比较忙",
    "为什么要训练30分钟",
    "训练记录",
  ])
    assert.equal(parseTrainingCommand(text), null, text);
});

test("confirming a suggestion from a previous local day never changes that plan", () => {
  const s = fresh(),
    plan = s.plans[0];
  plan.date = "2020-03-01";
  const change = proposeAdjustment(s, { id: "old", planId: plan.id, date: plan.date, minutes: 30 });
  const before = structuredClone(plan);
  assert.equal(change.status, "pending");
  assert.equal(adjustmentStatus(change, plan.date), "pending");
  assert.equal(adjustmentStatus(change, "2020-03-02"), "expired");
  assert.equal(applyAdjustment(s, change.id), false);
  assert.equal(change.status, "expired");
  assert.deepEqual(plan, before);
  const current = localDate();
  plan.date = current;
  const freshChange = proposeAdjustment(s, {
    id: "current",
    planId: plan.id,
    date: current,
    minutes: 30,
  });
  assert.equal(applyAdjustment(s, freshChange.id), true);
  assert.equal(plan.minutes, 30);
});

test("discomfort pause persists across subsequent requests until explicitly released", () => {
  const s = fresh();
  proposeAdjustment(s, { id: "pause", planId: "p", minutes: 10, pauseReason: "暂停演示" });
  proposeAdjustment(s, { id: "still", planId: "p", minutes: 10 });
  assert.equal(s.changes[1].status, "paused");
  assert.equal(s.plans[0].minutes, 20);
  delete s.settings.adjustmentHold;
  proposeAdjustment(s, { id: "resume", planId: "p", minutes: 10 });
  assert.equal(s.changes[2].status, "applied");
  assert.equal(s.plans[0].minutes, 10);
});
test("specific-plan context does not authorize adjustment of another date", () => {
  const s = fresh();
  s.plans[0].date = "2026-11-03";
  proposeAdjustment(s, { id: "future", planId: "p", minutes: 10, date: "2026-11-02" });
  assert.equal(s.changes[0].status, "paused");
  assert.equal(s.plans[0].minutes, 20);
});

test("automatic adjustment changes the execution prescription and only its associated plan", () => {
  const s = fresh();
  s.plans.push({ id: "other", templateId: "home-basic", minutes: 20 });
  proposeAdjustment(s, { id: "c", planId: "p", minutes: 10, reason: "时间有限" });
  assert.equal(s.changes[0].status, "applied");
  assert.equal(s.plans[1].minutes, 20);
  beginTraining(s, s.plans[0], "session");
  assert.equal(s.activeWorkout.targetMinutes, 10);
  assert.equal(
    s.activeWorkout.prescription.reduce((n, m) => n + m.sets, 0),
    2,
  );
  s.activeWorkout.checked = ["chair-0", "wall-0"];
  finishTraining(s, "2026-11-02");
  assert.equal(s.plans[0].done, true);
  assert.equal(s.plans[1].done, undefined);
  assert.deepEqual(
    s.workouts[0].completedSets.map((x) => x.exerciseId),
    ["chair", "wall"],
  );
  const original = structuredClone(s.workouts);
  restoreAdjustment(s, "c");
  assert.equal(s.plans[0].minutes, 20);
  assert.deepEqual(s.workouts, original);
  assert.equal(s.plans[0].done, true);
});
test("outside-range request waits; disabling AI before confirmation prevents mutation", () => {
  const s = fresh();
  proposeAdjustment(s, { id: "c", planId: "p", minutes: 30, reason: "延长" });
  assert.equal(s.changes[0].status, "pending");
  assert.equal(s.plans[0].minutes, 20);
  s.settings.ai = false;
  assert.equal(applyAdjustment(s, "c"), false);
  assert.equal(s.plans[0].minutes, 20);
  assert.equal(s.changes[0].status, "paused");
});
test("stale approval cannot overwrite a newer automatic adjustment", () => {
  const s = fresh();
  proposeAdjustment(s, { id: "long", planId: "p", minutes: 30, reason: "延长" });
  proposeAdjustment(s, { id: "short", planId: "p", minutes: 10, reason: "缩短" });
  assert.equal(applyAdjustment(s, "long"), false);
  assert.equal(s.plans[0].minutes, 10);
});
test("active session, existing execution and constraints pause changes", () => {
  for (const scenario of ["active", "record", "constraint"]) {
    const s = fresh();
    if (scenario === "active") beginTraining(s, s.plans[0], "started");
    if (scenario === "record") s.workouts.push({ id: "w", planId: "p" });
    if (scenario === "constraint") s.profile.constraints = "已有运动限制";
    const before = structuredClone(s.plans);
    proposeAdjustment(s, { id: "c", planId: "p", minutes: 10, reason: "缩短" });
    assert.equal(s.changes[0].status, "paused");
    assert.deepEqual(s.plans, before);
  }
});
test("confirmed longer plan reaches execution and partial completion stays partial", () => {
  const s = fresh();
  proposeAdjustment(s, { id: "c", planId: "p", minutes: 30, reason: "延长" });
  applyAdjustment(s, "c");
  beginTraining(s, s.plans[0], "session");
  assert.equal(
    s.activeWorkout.prescription.reduce((n, m) => n + m.sets, 0),
    9,
  );
  s.activeWorkout.checked = ["chair-0"];
  finishTraining(s, "2026-11-02");
  assert.equal(s.plans[0].progress, "partial");
  assert.equal(s.plans[0].done, false);
});
test("saving preparation does not create intake; portion accounting survives corrections and uses frozen ingredients", () => {
  const s = fresh();
  const batch = {
    id: "b",
    servings: 3,
    items: [{ foodId: "egg", grams: 300, snapshot: { name: "鸡蛋", nutrients: { kcal: 143 } } }],
  };
  s.batches.push(structuredClone(batch));
  assert.equal(s.meals.length, 0);
  assert.equal(remainingServings(s, "b"), 3);
  s.meals.push({
    id: "m",
    batchId: "b",
    batchPortions: 0.5,
    items: portionItems(s.batches[0], 0.5),
  });
  assert.equal(s.meals[0].items[0].grams, 50);
  assert.equal(remainingServings(s, "b"), 2.5);
  assert.equal(remainingServings(s, "b", "m"), 3);
  batch.items[0].grams = 900;
  assert.equal(s.batches[0].items[0].grams, 300);
  assert.equal(s.meals[0].items[0].snapshot.nutrients.kcal, 143);
});
