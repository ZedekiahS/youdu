// Turns the model's reading of one sentence into rows the person checks. Foods,
// recipes and every nutrient value come from the app's own libraries.
import { searchCatalog } from "./catalog-core.js";

const SLOTS = ["早餐", "午餐", "晚餐", "加餐"],
  RECIPE = "recipe:",
  positive = (n) => Number.isFinite(n) && n > 0 && n <= 10000;
export const isRecipe = (id) => id.startsWith(RECIPE);

// Structured output fixes the shape; the values are still checked here.
// `fallback` is the day being recorded when the sentence names none.
export function readMeal(reply, today, fallback = today, slot = "午餐") {
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(reply?.date) && !Number.isNaN(Date.parse(reply.date));
  return {
    date: valid && reply.date <= today ? reply.date : fallback,
    meal: SLOTS.includes(reply?.meal) ? reply.meal : slot,
    items: (Array.isArray(reply?.items) ? reply.items : [])
      .filter((i) => typeof i?.name === "string" && i.name.trim())
      .slice(0, 20)
      .map((i) => ({
        name: i.name.trim().slice(0, 100),
        amountText:
          String(i.amountText || "")
            .trim()
            .slice(0, 100) || "未说明",
        grams: positive(i.grams) ? Math.round(i.grams) : null,
        ml: positive(i.ml) ? Math.round(i.ml) : null,
        estimated: i.estimated !== false,
        terms: [
          ...new Set(
            [i.name, ...(Array.isArray(i.searchTerms) ? i.searchTerms : [])]
              .filter((t) => typeof t === "string")
              .map((t) => t.trim())
              .filter(Boolean),
          ),
        ].slice(0, 6),
      })),
  };
}
// Takes turns between the search terms, so a broad term cannot crowd out the rest.
export function candidatesFor(terms, entries, recipes, limit = 24) {
  const lists = terms.map((term) => [
    ...recipes
      .filter((r) => r.name.includes(term))
      .map((r) => ({ id: RECIPE + r.id, name: r.name, sourceLabel: "菜谱" })),
    ...searchCatalog(entries, term).slice(0, limit),
  ]);
  const found = new Map();
  for (let i = 0; found.size < limit && lists.some((l) => i < l.length); i++)
    for (const list of lists)
      if (list[i] && found.size < limit && !found.has(list[i].id))
        found.set(list[i].id, {
          id: list[i].id,
          label: `${list[i].name}（${list[i].sourceLabel || list[i].category}）`.slice(0, 300),
        });
  return [...found.values()];
}
export function applyPicks(items, reply) {
  const picks = new Map(
    (Array.isArray(reply?.picks) ? reply.picks : []).map((p) => [p?.index, p?.choice]),
  );
  return items.map((i, index) => ({ ...i, choice: i.options[picks.get(index)]?.id || "" }));
}
// Weight and volume are never converted into each other: a food logged in
// millilitres takes the millilitres, and stays blank when there are none.
export const amountFor = (item, food) => (food?.basisUnit === "ml" ? item.ml : item.grams) ?? "";
// A recipe portion is split by the recipe's ingredient weights, as elsewhere in
// the app without cooking loss.
export function recipePortion(recipe, grams) {
  const total = recipe.ingredients.reduce((sum, i) => sum + i.grams, 0);
  return recipe.ingredients.map((i) => ({
    ...i,
    // Keep even a trace of seasoning. Rounding here can turn it into zero.
    grams: (i.grams * grams) / total,
  }));
}
export const recipeOf = (id, recipeById) => recipeById[id.slice(RECIPE.length)];
