// Week summary from saved records only. Days without records are reported as
// unrecorded, never as zero intake.
import { calculate, formatNutrientAmount, nutrientReading } from "./nutrition-core.js";
import { localDate } from "./day-clock.js";
import { dailyTargets } from "./targets.js";
import { validDate } from "./validate-profile.js";

export function addDays(date, n) {
  const d = new Date(date + "T12:00:00");
  d.setDate(d.getDate() + n);
  return localDate(d);
}
// Monday of the week containing `date`.
export function weekStart(date) {
  const d = new Date(date + "T12:00:00");
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return localDate(d);
}
const avg = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
// An older profile can contain more than one reading for the same day.
export const measuredDays = (weights) => [...new Map(weights.map((w) => [w.date, w])).values()];
// Both the rolling trend and weekly report compare the displayed tenths of a kilogram.
export const weightTenths = (n) => (n == null ? null : Math.round(Number(n.toFixed(6)) * 10));

function referenceRange(days, key) {
  const values = days.map((d) => d.targets[key]).filter(Boolean);
  if (!values.length) return null;
  const min = Math.min(...values),
    max = Math.max(...values);
  return min === max ? String(min) : `${min} 至 ${max}`;
}

function summarize(state, start, today, lookup, changes) {
  const days = Array.from({ length: 7 }, (_, i) => addDays(start, i)).filter((d) => d <= today);
  const inWeek = (r) => r.date >= start && r.date <= days.at(-1);
  const meals = state.meals.filter(inWeek),
    workouts = state.workouts.filter(inWeek),
    weights = measuredDays(state.weights.filter(inWeek)).sort((a, b) =>
      a.date.localeCompare(b.date),
    ),
    plans = state.plans.filter((p) => p.type === "workout" && inWeek(p));
  const perDay = days.map((date) => {
    const entries = meals.filter((m) => m.date === date);
    const pending = (state.pendingMeals || []).some((m) => m.date === date);
    // A goal edit saves the old profile. The first edit after a day tells us
    // which targets were in force at the end of that day.
    const profile = changes.find((c) => c.date > date)?.before ?? state.profile;
    return {
      date,
      targets: Object.fromEntries(dailyTargets(profile).map((t) => [t.key, t.value])),
      recorded: entries.length > 0,
      pending,
      // A saved flag can predate the pending check, including in restored backups.
      complete: !pending && state.completeness?.[date] === "complete",
      n: entries.length
        ? calculate(
            entries.flatMap((m) => m.items),
            lookup,
          )
        : null,
    };
  });
  const counted = perDay.filter((d) => d.n),
    mean = (k) => {
      const readings = counted.map((d) => nutrientReading(d.n, k)).filter((r) => r.amount != null);
      return {
        value: avg(readings.map((r) => r.amount)),
        days: readings.length,
        lowerBound: readings.some((r) => r.lowerBound),
      };
    };
  const comparable = counted.filter((d) => d.complete && d.n.kcal != null && d.targets.kcal);
  const kcalReference = referenceRange(counted, "kcal");
  const water = days.map((d) => state.water?.[d]).filter((v) => v > 0);
  const pendingDates = perDay.filter((d) => d.pending).map((d) => d.date);
  return {
    start,
    end: addDays(start, 6),
    daysElapsed: days.length,
    recordedDays: counted.length,
    pendingDays: pendingDates.length,
    pendingDates,
    // Days with only entries still waiting for a matching food and amount.
    pendingOnlyDays: perDay.filter((d) => d.pending && !d.recorded).length,
    completeDays: perDay.filter((d) => d.recorded && d.complete).length,
    kcal: mean("kcal"),
    protein: mean("protein"),
    fiber: mean("fiber"),
    sodium: mean("sodium"),
    kcalReference,
    proteinReference: referenceRange(counted, "protein"),
    comparableDays: comparable.length,
    onTargetDays: kcalReference
      ? comparable.filter((d) => Math.abs(d.n.kcal - d.targets.kcal) <= d.targets.kcal * 0.1).length
      : null,
    sodiumOverDays: counted.some((d) => d.targets.sodium)
      ? counted.filter(
          (d) => d.targets.sodium && nutrientReading(d.n, "sodium").amount > d.targets.sodium,
        ).length
      : null,
    workouts: workouts.length,
    minutes: workouts.reduce((a, w) => a + (w.duration || 0), 0),
    plannedWorkouts: plans.length,
    plannedDone: plans.filter((x) => x.done).length,
    weightFirst: weights[0] || null,
    weightLast: weights.at(-1) || null,
    weightDays: weights.length,
    weightAvg: weights.length >= 2 ? avg(weights.map((w) => w.value)) : null,
    waterAvg: avg(water),
    waterDays: water.length,
    moods: days.map((d) => state.moods?.[d]).filter(Boolean),
  };
}
export function weeklyReport(state, start, today, lookup = {}) {
  // Older changes stored only a timestamp. LAN merges need not preserve order.
  const changes = (state.changes || [])
    .filter((c) => c.kind === "goal" && c.before && Number.isFinite(Date.parse(c.time)))
    .map((c) => ({ ...c, date: validDate(c.date) ? c.date : localDate(new Date(c.time)) }))
    .sort((a, b) => Date.parse(a.time) - Date.parse(b.time));
  const week = summarize(state, start, today, lookup, changes),
    previous = summarize(state, addDays(start, -7), today, lookup, changes);
  return { week, previous, notes: notesFor(week, previous) };
}
// Plain observations from the numbers above; no inference about causes.
function notesFor(w, prev) {
  const notes = [];
  const none = w.daysElapsed - w.recordedDays - w.pendingOnlyDays;
  const mixed = w.pendingDays - w.pendingOnlyDays;
  if (none || w.pendingDays)
    notes.push(
      [
        none ? `${none} 天没有饮食记录` : "",
        w.pendingOnlyDays ? `${w.pendingOnlyDays} 天只有待核对的饮食，尚未计入营养` : "",
        mixed ? `${mixed} 天还有部分饮食待核对，只统计已核对的部分，不计为完整记录` : "",
      ]
        .filter(Boolean)
        .join("，") + "。",
    );
  if (w.kcal.value != null && w.kcalReference)
    notes.push(
      `平均已记录热量 ${formatNutrientAmount("kcal", w.kcal.value, w.kcal.lowerBound)} 千卡，参考值 ${w.kcalReference} 千卡。` +
        (w.comparableDays
          ? `${w.comparableDays} 天记录完整且可对照，其中 ${w.onTargetDays} 天在当天参考值上下 10% 内。`
          : "尚无记录完整且可对照的日子。"),
    );
  if (w.protein.value != null && w.proteinReference)
    notes.push(
      `蛋白质平均 ${formatNutrientAmount("protein", w.protein.value, w.protein.lowerBound)} 克，参考 ${w.proteinReference} 克。`,
    );
  if (w.sodiumOverDays) notes.push(`至少 ${w.sodiumOverDays} 天的已记录钠超过你设的上限。`);
  if (w.workouts || prev.workouts)
    notes.push(
      `活动 ${w.workouts} 次、${w.minutes} 分钟，上周 ${prev.workouts} 次、${prev.minutes} 分钟。`,
    );
  if (w.weightDays || prev.weightDays) {
    const days = `本周称重 ${w.weightDays} 天，上周 ${prev.weightDays} 天。`;
    if (w.weightAvg == null || prev.weightAvg == null) {
      notes.push(days + "两周各至少测量 2 天后再比较周平均体重。");
    } else {
      const current = weightTenths(w.weightAvg);
      const diff = current - weightTenths(prev.weightAvg);
      const amount = (Math.abs(diff) / 10).toFixed(1);
      notes.push(
        days +
          `本周平均 ${(current / 10).toFixed(1)} 千克，` +
          (diff === 0 ? "与上周持平。" : `比上周平均${diff > 0 ? "高" : "低"} ${amount} 千克。`),
      );
    }
  }
  return notes;
}
