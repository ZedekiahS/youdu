import test from "node:test";
import assert from "node:assert/strict";
import { migrateState, validateBackup, asNewProfile, backupSnapshot } from "../src/storage-core.js";
import { stampChanges, mergeProfiles, markSynced, acknowledgeUpload } from "../src/sync-merge.js";
import { weeklyReport, weekStart } from "../src/weekly-report.js";
import { averageAt } from "../src/weight-trend.js";
import { beginTraining, repeatWorkout, exerciseProgress } from "../src/workflows.js";
import { reviseRecord, undoRecordCorrection } from "../src/record-history.js";
import { changeShoppingRecipe, checkShopping, shoppingItems } from "../src/preparation-state.js";
import { reviewLabels, copyMealSlot } from "../src/quick-log.js";
import { labelFood } from "../src/label-food.js";
import { calculate } from "../src/nutrition-core.js";
import { adjustBatch, removeRecord, restoreRecord } from "../src/record-history.js";
import { remainingGrams } from "../src/workflows.js";
import { recordFamilyPortion } from "../src/family-batches.js";

const day = "2026-12-26";
const make = () =>
  migrateState({ version: 2, profileId: "p", profile: { name: "自己" }, meals: [] });
const backup = (s) => ({ format: "youdu-backup", version: 2, state: backupSnapshot(s), files: [] });
const edit = (s, at, change) => {
  const copy = structuredClone(s);
  change(copy);
  stampChanges(s, copy, at);
  return copy;
};
const report = (s) => weeklyReport(s, weekStart(day), day);

test("correcting a drink offers 100 vs 150 kcal without changing historical snapshots or assuming density", () => {
  const s = make();
  const source = {
    id: "custom-drink",
    title: "燕麦饮",
    basis: "100ml",
    date: "2026-12-01",
    label: { energyUnit: "kcal", kcal: 60 },
    revision: "v1",
  };
  const meal = {
    id: "m1",
    date: source.date,
    meal: "早餐",
    title: source.title,
    items: [{ foodId: source.id, grams: 250, revision: "v1", snapshot: labelFood(source) }],
  };
  s.meals.push(meal);
  s.customFoods.push({ ...source, revision: "v2", label: { energyUnit: "kcal", kcal: 40 } });
  const review = reviewLabels(s, meal.items);
  assert.equal(review.changes.length, 1);
  assert.equal(calculate(review.latest).kcal, 100);
  s.customFoods[0].title = "青禾燕麦饮";
  copyMealSlot(s, {
    from: meal.date,
    to: "2026-12-02",
    slot: "早餐",
    makeId: () => "m2",
    useLatest: true,
  });
  copyMealSlot(s, { from: meal.date, to: "2026-12-03", slot: "早餐", makeId: () => "m3" });
  assert.deepEqual(
    validateBackup(backup(s)).state.meals.map((m) => calculate(m.items).kcal),
    [150, 100, 150],
  );
  s.customFoods[0].basis = "100g";
  assert.deepEqual(
    s.meals.map((m) => m.title),
    ["燕麦饮", "青禾燕麦饮", "燕麦饮"],
  );
  assert.equal(calculate(reviewLabels(s, meal.items).latest).kcal, 150);
  s.customFoods = [];
  assert.equal(reviewLabels(s, meal.items).changes[0].reason, "已从我的食品移除");
});
const pot = () => {
  const s = make();
  s.batches.push({
    id: "pot",
    date: "2026-12-01",
    title: "蒸蛋",
    servings: 3,
    cookedGrams: 500,
    items: [{ foodId: "egg", grams: 200, snapshot: { id: "egg", nutrients: { kcal: 143 } } }],
  });
  return s;
};
const gift = (s, id, grams) =>
  adjustBatch(s, {
    id,
    batchId: "pot",
    date: "2026-12-02",
    kind: "送出",
    batchPortions: (grams * 3) / 500,
  });
test("gift and discard reserve portions without logging intake, including family and restored files", () => {
  const s = pot();
  s.otherProfiles.b = migrateState({
    version: 2,
    profileId: "b",
    profile: { name: "家人" },
    meals: [],
  });
  recordFamilyPortion(s, {
    member: "b",
    batchId: "pot",
    grams: 100,
    date: "2026-12-02",
    meal: "午餐",
    id: "lunch",
  });
  gift(s, "g", 200);
  adjustBatch(s, { id: "d", batchId: "pot", date: "2026-12-02", kind: "丢弃", batchPortions: 0.3 });
  assert.equal(s.meals.length, 0);
  assert.equal(report(s).week.recordedDays, 0);
  assert.equal(remainingGrams(s, "pot"), 150);
  assert.throws(() => gift(s, "too-much", 151), /不足/);
  const restored = asNewProfile(backup(s), "new", () => "new-batch").state;
  assert.equal(remainingGrams(restored, "new-batch"), 150);
  assert.equal(restored.batchAdjustments[0].batchId, "new-batch");
  removeRecord(s, "batchAdjustments", "g");
  assert.equal(remainingGrams(s, "pot"), 350);
  gift(s, "g2", 300);
  assert.throws(() => restoreRecord(s, "batchAdjustments", "g"), /不足/);
  assert.equal(remainingGrams(s, "pot"), 50);
  const again = asNewProfile(backup(s), "new", () => "new-batch").state;
  assert.equal(again.deletedRecords[0].record.batchId, "new-batch");
});
test("different devices cannot give away the same remaining weight twice", () => {
  const a = edit(pot(), "T1", (s) => gift(s, "a", 150));
  const b = edit(pot(), "T2", (s) => gift(s, "b", 200));
  const both = mergeProfiles(a, b, "T3").state;
  assert.equal(remainingGrams(both, "pot"), 150);
  assert.equal(remainingGrams(mergeProfiles(b, both, "T4").state, "pot"), 150);
  const less = edit(both, "T5", (s) => removeRecord(s, "batchAdjustments", "a", "T5"));
  assert.equal(remainingGrams(mergeProfiles(a, less, "T6").state, "pot"), 300);
  const extra = edit(b, "T3", (s) => gift(s, "c", 200));
  assert.throws(() => mergeProfiles(a, extra), /份量超过/);
});

test("prepared food keeps the historical date, slot and pending entry until leaving meal entry", () => {
  const ctx = { date: "2026-12-02", meal: "早餐", pendingId: "p1" };
  let s = make();
  s.recordContext = ctx;
  s.pendingMeals.push({
    id: "p1",
    date: ctx.date,
    meal: ctx.meal,
    title: "鸡蛋",
    amountText: "半份",
  });
  for (const path of ["food/foods", "food/prepared", "batch/eggs"]) {
    s = migrateState(s, "p", path.split("/"));
    assert.deepEqual(s.recordContext, ctx);
  }
  assert.equal(migrateState(s, "p", ["food", "diary"]).recordContext, undefined);
  s.pendingMeals = [];
  assert.equal(migrateState(s, "p", ["food", "prepared"]).recordContext, undefined);
});
test("weekly weight comparison needs two measured days on each side and never says higher by zero", () => {
  const s = make();
  const weigh = (date, value) => s.weights.push({ date, value, id: date });
  weigh("2026-12-19", 68);
  weigh(day, 68);
  weigh(day, 68);
  assert.equal(averageAt(s.weights, day), null);
  assert.equal(report(s).week.weightDays, 1);
  assert.equal(report(s).week.weightAvg, null);
  assert.match(report(s).notes.at(-1), /本周称重 1 天，上周 1 天/);
  weigh("2026-12-24", 68);
  assert.doesNotMatch(report(s).notes.at(-1), /持平|高 |低 /);
  weigh("2026-12-17", 68);
  assert.match(report(s).notes.at(-1), /持平/);
  s.weights[0].value = 68.6;
  assert.match(report(s).notes.at(-1), /低 0.3/);
  // 68.05 and ~68.033 differ at the one decimal place shown by the app.
  s.weights[0].value = 68.1;
  weigh("2026-12-23", 68.1);
  assert.match(report(s).notes.at(-1), /低 0.1/);
});
test("shopping and bookmarks merge per recipe including removals, stale peers and re-adding", () => {
  for (const kind of ["saved", "shopping"]) {
    const a = edit(make(), "T1", (s) => s[kind].push("tomato-eggs"));
    const b = edit(make(), "T2", (s) => s[kind].push("banana-milk"));
    const { state: both, counts } = mergeProfiles(a, b, "T3");
    assert.deepEqual(both[kind], ["tomato-eggs", "banana-milk"]);
    assert.equal(counts.added, 1);
    const removed = edit(both, "T4", (s) => s[kind].shift());
    assert.deepEqual(mergeProfiles(removed, a, "T5").state[kind], ["banana-milk"]);
    assert.deepEqual(mergeProfiles(a, removed, "T5").state[kind], ["banana-milk"]);
    const revived = edit(removed, "T6", (s) => s[kind].push("tomato-eggs"));
    assert.equal(mergeProfiles(removed, revived).state[kind].length, 2);
    const old = make();
    old[kind] = ["legacy"];
    assert.deepEqual(mergeProfiles(old, b).state[kind], ["legacy", "banana-milk"]);
  }
});
test("shopping scales this trip without rewriting the recipe and keeps unrelated checks", () => {
  const recipes = {
    a: { servings: 2, ingredients: [{ foodId: "egg", grams: 100 }] },
    b: { servings: 1, ingredients: [{ foodId: "rice", grams: 150 }] },
  };
  const s = make();
  s.shopping = ["a", "b"];
  for (const id of ["egg", "rice"]) checkShopping(s, id, true, recipes);
  const bigger = edit(s, "T1", (x) => changeShoppingRecipe(x, recipes, "a", 3));
  assert.equal(shoppingItems(bigger, recipes)[0].grams, 150);
  assert.equal(recipes.a.servings, 2);
  assert.deepEqual(bigger.shoppingChecked, { rice: 150 });
  const imported = validateBackup(backup(bigger)).state;
  assert.deepEqual(mergeProfiles(s, imported).state.shoppingServings, { a: 3 });
  changeShoppingRecipe(imported, recipes, "a", "remove");
  assert.deepEqual(imported.shoppingServings, {});
  assert.deepEqual(imported.shopping, ["b"]);
  assert.deepEqual(imported.shoppingChecked, { rice: 150 });
});
test("a pull is not a confirmed upload and restoring a new profile starts without a receipt", () => {
  const start = markSynced(make(), {}, "T1");
  const other = edit(start, "T2", (s) => s.saved.push("r"));
  const merged = mergeProfiles(start, other, "T3").state;
  stampChanges(start, merged, "T4");
  assert.equal(merged.syncStamps["saved:r"], "T2");
  assert.equal(merged.lastSyncAt, "T1");
  assert.equal(merged.syncReceivedAt, "T3");
  merged.syncPendingUploads = [{ id: "reply", water: {}, corrections: {} }];
  acknowledgeUpload(merged, "missing");
  assert.equal(merged.lastSyncAt, "T1");
  acknowledgeUpload(merged, "reply");
  assert.notEqual(merged.lastSyncAt, "T1");
  assert.equal(merged.syncReceivedAt, undefined);
  const restored = asNewProfile(backup(merged), "new", () => "unused").state;
  assert.equal(restored.lastSyncAt, undefined);
  assert.equal(restored.syncBase, undefined);
});
test("duplicate executions need a decision tied to the records, and a retry keeps the decision", () => {
  const s = make();
  s.plans.push({ id: "walk", date: day, time: "17:30", type: "workout", title: "散步" });
  const [a, b] = ["a", "b"].map((id, i) =>
    edit(s, "T" + i, (x) => {
      x.plans[0].done = true;
      x.workouts.push({ id, planId: "walk", date: day, duration: 30, sets: 0, title: "散步" });
    }),
  );
  let group;
  assert.throws(
    () => mergeProfiles(a, b, "T3"),
    (e) => {
      group = e.workoutConflicts[0];
      return true;
    },
  );
  const choices = new Map([[group.key, "keep:a"]]);
  const one = mergeProfiles(a, b, "T4", [], choices).state;
  assert.equal(report(one).week.minutes, 30);
  assert.equal(report(one).week.plannedDone, 1);
  assert.equal(validateBackup(backup(one)).state.deletedRecords[0].record.id, "b");
  assert.equal(mergeProfiles(b, one, "T5").state.workouts.length, 1);
  const two = mergeProfiles(a, b, "T4", [], new Map([[group.key, "all"]])).state;
  assert.equal(report(two).week.minutes, 60);
  assert.equal(mergeProfiles(b, two, "T5").state.workouts.filter((w) => w.planId).length, 1);
  const later = edit(b, "T6", (x) => (x.workouts[0].duration = 60));
  assert.throws(() => mergeProfiles(a, later, "T7", [], choices), /核对/);
  assert.equal(a.workouts.length, 1);
  assert.equal(b.workouts.length, 1);
});
test("concurrent edits to the same reading and recipe require an explicit choice, including after a lost receipt", () => {
  const baseline = markSynced(
    edit(make(), "T1", (s) => {
      s.weights.push({ id: "w", date: day, value: 68 });
      s.customRecipes["own-one"] = {
        id: "own-one",
        name: "蒸蛋",
        steps: [],
        servings: 1,
        type: "自创菜谱",
        ingredients: pot().batches[0].items.map((i) => ({
          ...i,
          snapshot: { ...i.snapshot, name: "鸡蛋" },
        })),
      };
    }),
  );
  const change = (amount, servings) => (s) => {
    s.weights[0].value = amount;
    s.customRecipes["own-one"].servings = servings;
  };
  const a = edit(baseline, "T2", change(69, 2)),
    b = edit(baseline, "T3", change(70, 3));
  assert.equal(mergeProfiles(a, baseline, "T4").state.weights[0].value, 69);
  let conflicts;
  assert.throws(
    () => mergeProfiles(a, b, "T4"),
    (e) => {
      conflicts = e.recordConflicts;
      return conflicts.length === 2;
    },
  );
  const answers = new Map(conflicts.map((c) => [c.key, c.kind === "weights" ? "local" : "remote"]));
  assert.throws(
    () => mergeProfiles(a, edit(b, "T5", change(72, 4)), "T6", [], answers),
    /不同记录/,
  );
  const { state: chosen } = mergeProfiles(a, b, "T4", [], answers);
  assert.equal(chosen.weights[0].value, 69);
  assert.equal(chosen.customRecipes["own-one"].servings, 3);
  assert.equal(backupSnapshot(chosen).syncEdits, undefined);
  assert.equal(mergeProfiles(chosen, b, "T5").state.weights[0].value, 69);
  const attempt = {
    id: "receipt",
    edits: Object.fromEntries(Object.entries(chosen.syncEdits).map(([k, v]) => [k, v.at])),
    water: {},
    corrections: {},
  };
  chosen.syncPendingUploads = [attempt];
  const later = edit(chosen, "T6", change(71, 3));
  acknowledgeUpload(later, "receipt");
  assert.equal(later.syncEdits["weights:w"].from, "T4");
  assert.equal(mergeProfiles(later, chosen, "T7").state.weights[0].value, 71);
  acknowledgeUpload(chosen, "receipt");
  assert.equal(chosen.syncEdits, undefined);
  assert.equal(mergeProfiles(chosen, later, "T7").state.weights[0].value, 71);
  assert.equal(b.weights[0].value, 70);
});
test("the same correction on both devices needs no decision solely about history timestamps", () => {
  const baseline = markSynced(make());
  baseline.weights.push({ id: "w", date: day, value: 68 });
  const correct = (at) =>
    edit(baseline, at, (s) => reviseRecord(s, "weights", "w", { value: 69 }, at));
  const merged = mergeProfiles(correct("T1"), correct("T2"), "T3").state;
  assert.equal(merged.weights.length, 1);
  assert.equal(merged.weights[0].value, 69);
  assert.equal(merged.weights[0].corrections[0].before.value, 68);
});
test("two readings on a day can be reviewed before merge, and the one set aside can be recovered", () => {
  const measure = (id, value) => edit(make(), id, (s) => s.weights.push({ id, date: day, value }));
  const a = measure("T1", 68),
    b = measure("T2", 69),
    review = { reviewWeights: true };
  let group;
  assert.throws(
    () => mergeProfiles(a, b, "T3", [], undefined, review),
    (e) => {
      group = e.recordConflicts[0];
      return group.byDate;
    },
  );
  assert.equal(
    mergeProfiles(a, measure("T2", 68), "T3", [], undefined, review).state.weights.length,
    1,
  );
  const merged = mergeProfiles(a, b, "T4", [], new Map([[group.key, "T1"]]), review).state;
  assert.deepEqual(
    merged.weights.map((r) => r.value),
    [68],
  );
  assert.equal(mergeProfiles(b, merged, "T5", [], undefined, review).state.weights[0].value, 68);
  assert.equal(validateBackup(backup(merged)).state.deletedRecords[0].record.value, 69);
  removeRecord(merged, "weights", "T1");
  restoreRecord(merged, "weights", "T2");
  assert.equal(merged.weights[0].value, 69);
});
test("a repeat uses the original prescription, with empty progress and recoverable duration corrections", () => {
  const state = make();
  const move = { exerciseId: "chair", sets: 2, reps: 5 };
  const done = { exerciseId: "chair", set: 1, reps: 5, key: "chair-0" };
  state.workouts.push({
    id: "a",
    date: day,
    title: "居家",
    targetMinutes: 20,
    duration: 4,
    sets: 1,
    prescription: [move],
    completedSets: [done],
  });
  repeatWorkout(state, "a", "new", new Date(day + "T16:30"));
  assert.deepEqual(state.plans[0].training.moves, [move]);
  assert.equal(state.plans[0].done, undefined);
  beginTraining(state, state.plans[0], "run");
  assert.deepEqual(state.activeWorkout.checked, []);
  reviseRecord(state, "workouts", "a", { duration: 6 });
  assert.equal(report(state).week.minutes, 6);
  undoRecordCorrection(state, "workouts", "a");
  assert.equal(report(state).week.minutes, 4);
  state.workouts.push({
    id: "b",
    date: day,
    duration: 6,
    sets: 2,
    prescription: [move],
    completedSets: [done, { ...done, key: "chair-1", set: 2 }],
  });
  assert.equal(exerciseProgress(state.workouts).history.get("b")[0].diff, 5);
  validateBackup(backup(state));
});
