import test from "node:test";
import assert from "node:assert/strict";
import { weightAverages, weightTrend } from "../src/weight-trend.js";
const w = (date, value) => ({ date, value });
const weights = [
  w("2026-11-28", 73.2),
  w("2026-12-01", 72.8),
  w("2026-12-04", 73),
  w("2026-12-07", 72.6),
  w("2026-12-10", 72.4),
];

test("averages cover the seven days up to each measurement and need two of them", () => {
  const a = weightAverages(weights);
  assert.equal(a["2026-11-28"], null);
  assert.ok(Math.abs(a["2026-12-04"] - 73) < 1e-9);
  // 12-04 is the first day of the window ending 12-10.
  assert.ok(Math.abs(a["2026-12-10"] - (73 + 72.6 + 72.4) / 3) < 1e-6);
  assert.equal(weightAverages([w("2026-12-03", 70), w("2026-12-10", 69)])["2026-12-10"], null);
});

test("weekly change compares two separate weeks and measures progress toward either goal", () => {
  const lose = weightTrend(weights, 68);
  assert.equal(lose.change, -0.3);
  assert.equal(lose.toGoal, -4.7);
  assert.equal(lose.closer, 0.3);
  assert.equal(weightTrend(weights, 80).closer, -0.3);
  const noGoal = weightTrend(weights, null);
  assert.deepEqual([noGoal.toGoal, noGoal.closer], [null, null]);
  assert.equal(weightTrend(weights.slice(2), 68).change, null);
  assert.equal(weightTrend([], 68), null);
});

test("the distance to the goal matches the average and goal shown on screen", () => {
  const pair = (a, b, target) => weightTrend([w("2026-12-09", a), w("2026-12-10", b)], target);
  // 70.05 is shown as 70.1, so a goal of 70 is not reached yet.
  const near = pair(70, 70.1, 70);
  assert.deepEqual([near.average, near.toGoal], [70.1, -0.1]);
  const above = pair(71.6, 71.5, 70);
  assert.deepEqual([above.average, above.toGoal], [71.6, -1.6]);
  assert.equal(pair(69.9, 70.1, 70).toGoal, 0);
  assert.equal(pair(127.9, 128, 128).average, 128);
});
