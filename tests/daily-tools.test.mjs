import test from "node:test";
import assert from "node:assert/strict";
import { asNewProfile, backupSnapshot, migrateState } from "../src/storage-core.js";
import { mergeProfiles, stampChanges } from "../src/sync-merge.js";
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

test("an old complete flag cannot turn a partly matched day into an on-target day", () => {
  const date = "2026-12-07";
  const s = profile([meal("known", date, "早餐", 1200)], {
    profile: { name: "我", kcal: 1800 },
    completeness: { [date]: "complete" },
    pendingMeals: [{ id: "p", date, meal: "午餐", title: "香菇鸡肉饭", amountText: "一碗" }],
  });
  const { week, notes } = weeklyReport(s, date, date);
  assert.equal(week.completeDays, 0);
  assert.equal(week.onTargetDays, 0);
  assert.equal(week.kcal.value, 1800);
  assert.equal(week.recordedDays, 1);
  assert.equal(week.pendingOnlyDays, 0);
  assert.ok(notes.some((n) => n.includes("待核对")));
  s.pendingMeals[0].date = "2026-12-08";
  assert.equal(weeklyReport(s, date, date).week.onTargetDays, 1);
});

const nutrientMeal = (date, foods) =>
  meal(date, date, "午餐", 100, {
    items: foods.map(({ sodium, fiber }) => ({
      foodId: food.id,
      grams: 100,
      snapshot: { ...food, nutrients: { ...food.nutrients, sodium, fiber } },
    })),
  });

test("weekly sodium and fiber include partially measured days at full precision", () => {
  const s = profile(
    [
      nutrientMeal("2026-12-07", [{ sodium: 600, fiber: 1 }]),
      nutrientMeal("2026-12-08", [
        { sodium: 2200, fiber: 4.625 },
        { sodium: null, fiber: null },
      ]),
    ],
    { profile: { name: "我", sodiumLimit: 2000 } },
  );
  const { week } = weeklyReport(s, "2026-12-07", "2026-12-08");
  assert.deepEqual(week.sodium, { value: 1400, days: 2, lowerBound: true });
  assert.deepEqual(week.fiber, { value: 2.8125, days: 2, lowerBound: true });
  assert.equal(week.sodiumOverDays, 1);
});

test("weekly nutrient coverage distinguishes missing, partial zero and measured zero", () => {
  const s = profile(
    [
      nutrientMeal("2026-12-07", [{ sodium: null, fiber: 0 }]),
      nutrientMeal("2026-12-08", [
        { sodium: 0, fiber: null },
        { sodium: null, fiber: null },
      ]),
      nutrientMeal("2026-12-09", [
        { sodium: 2000, fiber: null },
        { sodium: null, fiber: null },
      ]),
      nutrientMeal("2026-12-10", [{ sodium: 2000, fiber: null }]),
    ],
    { profile: { name: "我", sodiumLimit: 2000 } },
  );
  s.pendingMeals.push({
    id: "p",
    date: "2026-12-11",
    meal: "午餐",
    title: "外卖",
    amountText: "一份",
  });
  const monday = weeklyReport(s, "2026-12-07", "2026-12-07").week;
  assert.deepEqual(monday.sodium, { value: null, days: 0, lowerBound: false });
  assert.deepEqual(monday.fiber, { value: 0, days: 1, lowerBound: false });
  const tuesday = weeklyReport(s, "2026-12-07", "2026-12-08").week;
  assert.deepEqual(tuesday.sodium, { value: 0, days: 1, lowerBound: true });
  const { week } = weeklyReport(s, "2026-12-07", "2026-12-12");
  assert.equal(week.recordedDays, 4);
  assert.equal(week.pendingOnlyDays, 1);
  assert.deepEqual(week.sodium, { value: 4000 / 3, days: 3, lowerBound: true });
  assert.deepEqual(week.fiber, { value: 0, days: 1, lowerBound: false });
  assert.equal(
    week.sodiumOverDays,
    0,
    "neither a total nor a lower bound equal to the limit proves an excess",
  );
  s.profile.sodiumLimit = 1999;
  assert.equal(weeklyReport(s, "2026-12-07", "2026-12-12").week.sodiumOverDays, 2);
});

test("goal edits leave past reports unchanged, including after sync and backup restore", () => {
  const date = "2026-12-06";
  const sunday = nutrientMeal(date, [{ sodium: 1900, fiber: 10 }]);
  sunday.items[0].snapshot.nutrients.kcal = 1800;
  const original = profile([sunday], {
    profile: { name: "我", kcal: 1800, proteinTarget: 80, sodiumLimit: 2000 },
    completeness: { [date]: "complete" },
  });
  const report = (s) => weeklyReport(s, "2026-11-30", "2026-12-07");
  const expected = report(original);
  assert.equal(expected.week.onTargetDays, 1);
  assert.equal(expected.week.sodiumOverDays, 0);
  const edited = structuredClone(original);
  // Old goal records had a timestamp but no explicit local day.
  const time = new Date(2026, 11, 7, 0, 5).toISOString();
  edited.changes.push({ id: "goal", kind: "goal", time, before: { ...edited.profile } });
  Object.assign(edited.profile, { kcal: 2200, proteinTarget: 100, sodiumLimit: 1700 });
  stampChanges(original, edited, time);
  const merged = mergeProfiles(original, edited).state;
  assert.equal(merged.profile.kcal, 2200);
  const backup = { format: "youdu-backup", version: 2, state: backupSnapshot(merged), files: [] };
  const restored = asNewProfile(backup, "restored", () => "new-id").state;
  for (const s of [edited, merged, restored]) {
    assert.deepEqual(report(s), expected);
    assert.deepEqual(weeklyReport(s, "2026-12-07", "2026-12-07").previous, expected.week);
  }
});

test("a mixed week compares each day to its final local goal and skips unset days", () => {
  const dates = ["2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10"];
  const first = { kcal: 1800, proteinTarget: 80, sodiumLimit: 2000 };
  const second = { kcal: 2200, proteinTarget: 100, sodiumLimit: 1600 };
  const change = (date, time, before) => ({ kind: "goal", date, time, before });
  const s = profile(
    dates.map((date) => meal(date, date, "午餐", 1200)),
    {
      completeness: Object.fromEntries(dates.map((d) => [d, "complete"])),
      changes: [
        change(dates[3], "2026-12-10T09:00:00Z", second),
        change(dates[2], "2026-12-09T08:00:00Z", { kcal: 2400, sodiumLimit: 1200 }),
        change(dates[1], "2026-12-07T16:15:00Z", {}),
        change(dates[2], "2026-12-09T07:00:00Z", first),
      ],
    },
  );
  const { week, notes } = weeklyReport(s, dates[0], dates[3]);
  assert.equal(week.completeDays, 4);
  assert.equal(week.comparableDays, 2);
  assert.equal(week.onTargetDays, 1);
  assert.equal(week.sodiumOverDays, 1);
  assert.ok(notes.some((n) => n.includes("1800 至 2200 千卡")));
  assert.ok(notes.some((n) => n.includes("80 至 100 克")));
  const before = weeklyReport(s, dates[0], dates[0]).week;
  assert.equal(before.onTargetDays, null);
  assert.equal(before.sodiumOverDays, null);
});
