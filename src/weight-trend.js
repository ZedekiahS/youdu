// Seven-day averages smooth out daily water changes. They use measurements
// only: days without one are not filled in, and a window with a single
// measurement has no average.
import { addDays } from "./weekly-report.js";
const WINDOW = 7,
  MIN_MEASUREMENTS = 2;
export function averageAt(weights, date) {
  const from = addDays(date, 1 - WINDOW),
    values = weights.filter((w) => w.date >= from && w.date <= date).map((w) => w.value);
  return values.length < MIN_MEASUREMENTS
    ? null
    : values.reduce((a, b) => a + b, 0) / values.length;
}
export const weightAverages = (weights) =>
  Object.fromEntries(weights.map((w) => [w.date, averageAt(weights, w.date)]));
const round1 = (n) => Math.round(n * 10) / 10 || 0;
// The latest average, its change from the seven days before, and the distance
// to the goal. `closer` is how much nearer the goal the average moved.
export function weightTrend(weights, target) {
  const last = weights.at(-1);
  if (!last) return null;
  const average = averageAt(weights, last.date),
    before = averageAt(weights, addDays(last.date, -WINDOW)),
    both = average != null && before != null,
    goal = average != null && target > 0;
  return {
    date: last.date,
    average,
    change: both ? round1(average - before) : null,
    toGoal: goal ? round1(target - average) : null,
    closer: both && goal ? round1(Math.abs(before - target) - Math.abs(average - target)) : null,
  };
}
