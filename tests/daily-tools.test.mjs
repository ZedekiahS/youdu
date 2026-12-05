import test from "node:test";
import assert from "node:assert/strict";
import { migrateState } from "../src/storage-core.js";
import { recentMeals, copySource, copyMealSlot } from "../src/quick-log.js";
import { estimateTargets, dailyTargets } from "../src/targets.js";
import { weeklyReport, weekStart } from "../src/weekly-report.js";

const food = {
  id: "egg",
  name: "鸡蛋",
  basisUnit: "g",
  nutrients: { kcal: 150, protein: 12, fat: 10, carbs: 1, fiber: 0, sodium: 140 },
};
const meal = (id, date, slot, grams = 100, extra = {}) => ({
  id,
  date,
  meal: slot,
  title: "水煮蛋",
  items: [{ foodId: "egg", grams, snapshot: food }],
  ...extra,
});
const profile = (meals, more = {}) =>
  migrateState({ version: 2, profileId: "p", profile: { name: "我" }, meals, ...more });

test("recent meals are distinct, newest first, and skip batch portions", () => {
  const list = recentMeals([
    meal("a", "2026-12-01", "早餐"),
    meal("b", "2026-12-03", "早餐"),
    meal("c", "2026-12-02", "午餐", 50),
    meal("d", "2026-12-04", "晚餐", 80, { batchId: "x", batchPortions: 1 }),
  ]);
  assert.deepEqual(
    list.map((m) => m.id),
    ["b", "c"],
  );
});

test("copying a meal slot adds new records with the same snapshots and resets completeness", () => {
  const s = profile([meal("a", "2026-12-03", "午餐"), meal("b", "2026-12-03", "晚餐")], {
    completeness: { "2026-12-04": "complete" },
  });
  const source = copySource(s.meals, "2026-12-04", "午餐");
  assert.equal(source.date, "2026-12-03");
  assert.equal(copySource(s.meals, "2026-12-20", "午餐"), null, "older than a week is not offered");
  let n = 0;
  const n2 = copyMealSlot(s, {
    from: "2026-12-03",
    to: "2026-12-04",
    slot: "午餐",
    makeId: () => "new" + n++,
  });
  assert.equal(n2, 1);
  const copy = s.meals.find((m) => m.id === "new0");
  assert.equal(copy.date, "2026-12-04");
  assert.equal(copy.copiedFrom, "a");
  assert.deepEqual(copy.items[0].snapshot, food);
  assert.equal(s.completeness["2026-12-04"], "review");
});

test("the estimate needs every input and never goes below resting energy", () => {
  const p = { sex: "女", birthYear: 1990, height: 165, weight: 60, activity: "久坐", goal: "减脂" };
  assert.deepEqual(estimateTargets({ ...p, sex: "" }, 2026).missing, ["性别"]);
  const e = estimateTargets(p, 2026);
  // 10*60 + 6.25*165 - 5*36 - 161 = 1290.25; ×1.2 = 1548.3; ×0.85 = 1316 → 1320
  assert.equal(e.bmr, 1290);
  assert.equal(e.kcal, 1320);
  assert.equal(e.protein, 72);
  assert.equal(
    estimateTargets({ ...p, weight: 45, height: 150 }, 2026).kcal >=
      estimateTargets({ ...p, weight: 45, height: 150 }, 2026).bmr,
    true,
  );
  assert.deepEqual(
    dailyTargets({ kcal: 1800, sodiumLimit: 2000, proteinTarget: null }).map((t) => t.key),
    ["kcal", "sodium"],
  );
});

test("the weekly report averages recorded days only and compares with last week", () => {
  const s = profile(
    [
      meal("a", "2026-12-01", "午餐", 1000),
      meal("b", "2026-12-02", "午餐", 1200),
      meal("c", "2026-11-25", "午餐", 800),
    ],
    {
      profile: { name: "我", kcal: 1600 },
      completeness: { "2026-12-01": "complete" },
      weights: [
        { id: "w1", date: "2026-12-01", value: 70 },
        { id: "w2", date: "2026-12-03", value: 69.4 },
      ],
      workouts: [{ id: "x", date: "2026-12-02", duration: 30 }],
    },
  );
  assert.equal(weekStart("2026-12-03"), "2026-11-30");
  const { week, previous, notes } = weeklyReport(s, "2026-11-30", "2026-12-03");
  assert.equal(week.daysElapsed, 4);
  assert.equal(week.recordedDays, 2);
  assert.equal(week.kcal.value, 1650, "(1500 + 1800) / 2, not divided by 4");
  assert.equal(week.onTargetDays, 1, "1500 is within 10% of 1600 and the day is marked complete");
  assert.equal(previous.kcal.value, 1200);
  assert.equal(week.minutes, 30);
  assert.ok(notes[0].includes("2 天没有饮食记录"));
  s.pendingMeals.push({
    id: "p",
    date: "2026-12-03",
    meal: "晚餐",
    title: "外卖",
    amountText: "一份",
  });
  const withPending = weeklyReport(s, "2026-11-30", "2026-12-03");
  assert.equal(withPending.week.pendingOnlyDays, 1);
  assert.ok(withPending.notes[0].startsWith("1 天没有饮食记录，1 天只有待核对的饮食"));
});
