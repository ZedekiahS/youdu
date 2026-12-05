// Faster re-logging: meals eaten recently, and copying a meal slot from an
// earlier day. Copies keep the original food snapshots and go through addMeal,
// so they invalidate completeness and can be corrected or deleted as usual.
import { addMeal } from "./record-history.js";

const signature = (m) => m.title + "|" + m.items.map((i) => i.foodId + ":" + i.grams).join(",");
// Distinct recent meals, newest first. Batch portions are left out: they draw
// on one specific preparation that may already be used up.
export function recentMeals(meals, { limit = 6, since } = {}) {
  const seen = new Set(),
    out = [];
  const ordered = meals
    .filter((m) => !m.batchId && (!since || m.date >= since))
    .slice()
    .sort((a, b) => (b.date + (b.createdAt || "")).localeCompare(a.date + (a.createdAt || "")));
  for (const m of ordered) {
    const key = signature(m);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(m);
    if (out.length >= limit) break;
  }
  return out;
}
// The most recent earlier day (within `days`) that has this meal slot recorded.
export function copySource(meals, date, slot, days = 7) {
  const earlier = meals
    .filter((m) => m.meal === slot && !m.batchId && m.date < date)
    .map((m) => m.date)
    .sort()
    .at(-1);
  if (!earlier) return null;
  const gap = (Date.parse(date) - Date.parse(earlier)) / 86400000;
  if (gap > days) return null;
  return {
    date: earlier,
    meals: meals.filter((m) => m.date === earlier && m.meal === slot && !m.batchId),
  };
}
export function copyMealSlot(state, { from, to, slot, makeId, now = new Date().toISOString() }) {
  const source = state.meals.filter((m) => m.date === from && m.meal === slot && !m.batchId);
  if (!source.length) throw Error("那一天的这一餐已没有可复制的记录");
  for (const m of source)
    addMeal(state, {
      id: makeId(),
      title: m.title,
      items: structuredClone(m.items),
      meal: slot,
      date: to,
      createdAt: now,
      quantityMethod: m.quantityMethod,
      ...(m.recipeId ? { recipeId: m.recipeId } : {}),
      copiedFrom: m.id,
    });
  return source.length;
}
export function dayBefore(date) {
  const d = new Date(date + "T12:00:00");
  d.setDate(d.getDate() - 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
