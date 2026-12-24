export const nutrientKeys = ["kcal", "protein", "fat", "carbs", "fiber", "sodium"];
export const nutrientLabels = {
  kcal: "热量",
  protein: "蛋白质",
  fat: "脂肪",
  carbs: "碳水化合物",
  fiber: "膳食纤维",
  sodium: "钠",
};
// Amounts live in `grams`. Foods labelled per 100 ml are recorded in
// millilitres instead and never converted to grams.
export const amountUnit = (food) => (food?.basisUnit === "ml" ? "毫升" : "克");
export const revisionOf = (f) => f?.revision || `sr2018-${f?.fdcId}-r1`;
export function calculate(items = [], lookup = {}) {
  const out = Object.fromEntries(nutrientKeys.map((k) => [k, 0]));
  out.missing = [];
  // Known part of a nutrient that some food lacks; shown as a lower bound, never as the total.
  const known = {};
  for (const item of items) {
    const f = item.snapshot || lookup[item.foodId];
    if (!f || !Number.isFinite(item.grams) || item.grams < 0)
      throw new Error("食品或份量无效，请核对原始记录");
    if (f.basisUnit && !["g", "ml"].includes(f.basisUnit))
      throw new Error("此食品不是克或毫升基准，不能直接换算");
    for (const k of nutrientKeys) {
      const v = f.nutrients?.[k];
      if (v == null) {
        out.missing.push(k);
        out[k] = null;
      } else {
        if (!Number.isFinite(v) || v < 0) throw Error("营养数值无效，请核对原始来源");
        known[k] = (known[k] ?? 0) + (v * item.grams) / 100;
        if (out[k] != null) out[k] += (v * item.grams) / 100;
      }
    }
  }
  out.missing = [...new Set(out.missing)];
  out.partial = Object.fromEntries(
    out.missing.filter((k) => known[k] != null).map((k) => [k, known[k]]),
  );
  return out;
}
// Only lower bounds round down. Fully measured totals retain ordinary display rounding.
export function formatNutrientAmount(key, amount, lowerBound) {
  if (amount == null) return "缺失";
  const digits = key === "kcal" || key === "sodium" ? 0 : 1;
  const scale = 10 ** digits;
  const shown = lowerBound ? Math.floor(amount * scale) / scale : amount;
  return (
    (lowerBound ? "≥ " : "") + shown.toLocaleString("zh-CN", { maximumFractionDigits: digits })
  );
}
export function nutrientReading(totals, key) {
  const lowerBound = totals[key] == null && totals.partial?.[key] != null;
  const amount = lowerBound ? totals.partial[key] : totals[key];
  const text = formatNutrientAmount(key, amount, lowerBound);
  const unit = key === "kcal" ? "千卡" : key === "sodium" ? "毫克" : "克";
  return { amount, lowerBound, text, unit };
}
export function perServing(n, servings) {
  const scale = (v) => (v == null ? null : v / servings);
  return {
    ...Object.fromEntries(nutrientKeys.map((k) => [k, scale(n[k])])),
    missing: n.missing,
    partial: Object.fromEntries(Object.entries(n.partial || {}).map(([k, v]) => [k, scale(v)])),
  };
}
// Foods in these items that lack a value for each missing nutrient.
export function missingSources(items = [], lookup = {}) {
  const out = {};
  for (const item of items) {
    const f = item.snapshot || lookup[item.foodId];
    for (const k of nutrientKeys)
      if (f?.nutrients?.[k] == null) (out[k] ??= []).includes(f.name) || out[k].push(f.name);
  }
  return out;
}
export function mealFingerprint(meals) {
  return JSON.stringify(
    meals.map((m) => [
      m.id,
      m.date,
      m.meal,
      m.items.map((i) => [i.foodId, revisionOf(i.snapshot), i.grams]),
    ]),
  );
}
export function contributions(meals, key, lookup = {}) {
  return meals.flatMap((m) =>
    m.items.map((i, index) => ({
      mealId: m.id,
      date: m.date,
      meal: m.meal,
      title: m.title,
      index,
      foodId: i.foodId,
      revision: revisionOf(i.snapshot || lookup[i.foodId]),
      grams: i.grams,
      snapshot: i.snapshot || lookup[i.foodId],
      value: calculate([i], lookup)[key],
    })),
  );
}
