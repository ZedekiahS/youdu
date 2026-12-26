// Turns the model's reading of one sentence into rows the person checks. Foods,
// recipes and every nutrient value come from the app's own libraries.
import { matchesWords, searchCatalog } from "./catalog-core.js";
import { labelFood } from "./label-food.js";
import { recipeAmounts } from "./preparation-state.js";
import { cookedPortion, portionItems, remainingGrams, remainingServings } from "./workflows.js";

const SLOTS = ["早餐", "午餐", "晚餐", "加餐"],
  RECIPE = "recipe:";
export const isRecipe = (id) => id.startsWith(RECIPE);

function readAmount(n, estimated) {
  if (!Number.isFinite(n) || n <= 0 || n > 10000) return null;
  return estimated === false ? n : Math.round(n);
}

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
        grams: readAmount(i.grams, i.estimated),
        ml: readAmount(i.ml, i.estimated),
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
      .filter((r) => matchesWords(r.name, term))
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
  if (byServing({ recipe })) throw Error("配方含毫升用量，请按份或实际熟重记录");
  const total = recipe.ingredients.reduce((sum, i) => sum + i.grams, 0);
  return recipe.ingredients.map((i) => ({
    ...i,
    // Keep even a trace of seasoning. Rounding here can turn it into zero.
    grams: (i.grams * grams) / total,
  }));
}
export const recipeOf = (id, recipeById) => recipeById[id.slice(RECIPE.length)];

// Private choices never enter the model's candidate list. Build them from this
// profile when reviewing, including when a review is reopened after a reload.
export function personalMenu(state, recipeById) {
  const menu = new Map();
  for (const [id, draft] of Object.entries(state.recipeDrafts || {})) {
    const base = recipeById[id];
    if (base)
      menu.set("mine:" + id, {
        name: base.name,
        label: base.name + "（我的配方）",
        recipe: { servings: draft.servings, ingredients: recipeAmounts(base, draft) },
      });
  }
  for (const recipe of Object.values(state.customRecipes || {})) {
    if (!recipe.archived)
      menu.set("mine:" + recipe.id, {
        name: recipe.name,
        label: recipe.name + "（我的配方 · 自创）",
        recipe,
      });
  }
  for (const entry of state.customFoods || []) {
    const food = labelFood(entry);
    menu.set(food.id, {
      name: food.name,
      label: food.name + "（本人按标签录入" + (food.brand ? " · " + food.brand : "") + "）",
      food,
    });
  }
  for (const batch of [...(state.batches || [])].reverse()) {
    const name = batch.title || recipeById[batch.recipeId]?.name || "已做好的菜";
    menu.set("batch:" + batch.id, {
      name,
      label: `${name}（已做好的菜 · ${batch.date} · ${batch.cookedGrams ? batch.cookedGrams + " 克" : batch.servings + " 份"}）`,
      batch,
    });
  }
  return menu;
}

export function personalMatches(item, menu) {
  const options = [],
    exact = [];
  for (const [id, { name, label, food, batch }] of menu) {
    const same = matchesWords(name, item.name) && matchesWords(item.name, name);
    if (
      !same &&
      !item.terms.some((t) => matchesWords(name, t) || (food?.brand && matchesWords(food.brand, t)))
    )
      continue;
    options.push({ id, label });
    // A batch reserves real portions. Only the user can select one.
    if (
      !batch &&
      (same || (isRecipe(item.choice || "") && id === "mine:" + item.choice.slice(RECIPE.length)))
    )
      exact.push(id);
  }
  return {
    ...item,
    choice: exact.length === 1 ? exact[0] : item.choice,
    options: [...options, ...item.options],
  };
}

// Keep the evidence of the reviewed version compact. A different recipe or
// unit on returning from another page must be explicitly chosen again.
export function menuVersion(source) {
  if (!source) return undefined;
  if (source.food) return source.food.revision;
  const { recipe, batch } = source;
  return JSON.stringify([
    source.label,
    (recipe || batch).servings,
    (recipe?.ingredients || batch.items).map((i) => [i.foodId, i.grams, i.snapshot?.revision]),
  ]);
}

export function byServing(source) {
  if (source?.batch) return !source.batch.cookedGrams;
  return source?.recipe?.ingredients.some((i) => i.snapshot?.basisUnit === "ml");
}

export function batchMeal(batch, amount) {
  return batch.cookedGrams
    ? cookedPortion(batch, amount)
    : {
        batchId: batch.id,
        batchPortions: amount,
        recipeId: batch.recipeId,
        items: portionItems(batch, amount),
      };
}

// A meal can include the same dish more than once and several different pots.
// Check all claims together, and keep a single editable record for each pot.
export function batchClaims(rows, menu, state, date) {
  const claims = new Map();
  for (const row of rows) {
    const source = menu.get(row.choice);
    if (!source?.batch || row.loading) continue;
    const { batch, name } = source;
    if (!claims.has(batch.id))
      claims.set(batch.id, {
        batch,
        name,
        amount: 0,
        unit: batch.cookedGrams ? "克" : "份",
        available: batch.cookedGrams
          ? remainingGrams(state, batch.id)
          : remainingServings(state, batch.id),
      });
    const claim = claims.get(batch.id);
    const portion = Number(row.amount);
    if (!Number.isFinite(portion) || portion < 0) claim.error = "请核对实际摄入量。";
    else {
      claim.amount += portion;
      if (Number(portion.toFixed(2)) !== portion) claim.fraction = true;
    }
  }
  for (const claim of claims.values()) {
    const { batch, name, available, unit } = claim;
    // A family member may have taken e.g. one third of a weighed dish. Preserve
    // the exact remainder when finishing it, even across two rows of this meal.
    if (batch.cookedGrams && available > 0 && Math.abs(claim.amount - available) < 1e-7)
      claim.amount = available;
    else if (claim.fraction) claim.error = "请核对实际摄入量，最多保留两位小数。";
    else claim.amount = Number(claim.amount.toFixed(2));
    if (date < batch.date)
      claim.error = `${name} 在 ${batch.date} 做好，记录日期不能早于制作日期。`;
    else if (!claim.error && claim.amount > available)
      claim.error = `${name} 本餐共 ${claim.amount} ${unit}，已超过剩余的 ${Number(available.toFixed(3))} ${unit}。`;
  }
  return claims;
}

export function availableForRow(claim, amount) {
  if (claim.amount === claim.available) return Number(amount);
  const others = Number((claim.amount - Number(amount)).toFixed(2));
  return Math.max(0, claim.available - others);
}
