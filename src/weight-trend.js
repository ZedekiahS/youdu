// Seven-day averages smooth out daily water changes. They use measurements
// only: days without one are not filled in, and a window with a single
// measurement has no average.
import { addDays, measuredDays, weightTenths } from "./weekly-report.js";
const WINDOW = 7,
  MIN_MEASUREMENTS = 2;
export function averageAt(weights, date) {
  const from = addDays(date, 1 - WINDOW),
    values = measuredDays(weights.filter((w) => w.date >= from && w.date <= date)).map(
      (w) => w.value,
    );
  if (values.length < MIN_MEASUREMENTS) return null;
  // Drop binary noise (127.94999999999999), which would round the wrong way.
  return Number((values.reduce((a, b) => a + b, 0) / values.length).toFixed(6));
}
export const weightAverages = (weights) =>
  Object.fromEntries(weights.map((w) => [w.date, averageAt(weights, w.date)]));
// The latest average, its change from the seven days before, and the distance
// to the goal. `closer` is how much nearer the goal the average moved.
// The distance is between the two numbers shown on screen (one decimal each),
// so the goal is only reached when the shown average equals the shown goal.
export function weightTrend(weights, target) {
  const last = weights.at(-1);
  if (!last) return null;
  const average = weightTenths(averageAt(weights, last.date)),
    before = weightTenths(averageAt(weights, addDays(last.date, -WINDOW))),
    both = average != null && before != null,
    goal = average != null && target > 0 ? weightTenths(target) : null;
  return {
    date: last.date,
    average: average == null ? null : average / 10,
    change: both ? (average - before) / 10 : null,
    toGoal: goal == null ? null : (goal - average) / 10,
    closer: both && goal != null ? (Math.abs(before - goal) - Math.abs(average - goal)) / 10 : null,
  };
}
