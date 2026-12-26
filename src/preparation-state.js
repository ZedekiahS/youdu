// Preparation progress and shopping checks belong to the current local profile.
export function recipeAmounts(recipe, draft = recipe) {
  // Personal recipes already store the amount for the whole dish. Keep the
  // measured precision when moving between the editor, cooking and the diary.
  if (recipe.id?.startsWith("own-")) return draft.ingredients.map((i) => ({ ...i }));
  return draft.ingredients.map((i) => ({
    ...i,
    grams: Number(((i.grams * draft.servings) / recipe.servings).toFixed(2)),
  }));
}
export function cookingProgress(state, recipeId, id, now = Date.now()) {
  return (
    state.cookingDrafts?.[recipeId] || { id, step: 0, startedAt: now, pausedAt: now, pausedMs: 0 }
  );
}
export function finishCooking(state, recipeId, batch) {
  state.batches ||= [];
  if (!state.batches.some((b) => b.id === batch.id)) state.batches.push(batch);
  if (state.cookingDrafts) delete state.cookingDrafts[recipeId];
  if (state.ingredientChecks) delete state.ingredientChecks[recipeId];
}
export function shoppingItems(state, recipes) {
  const grouped = {};
  for (const id of state.shopping) {
    const r = state.customRecipes?.[id] || recipes[id];
    if (!r) throw Error("清单中的菜谱不存在，请核对备份");
    const d = state.recipeDrafts?.[id] || r;
    const scale = (state.shoppingServings?.[id] ?? d.servings) / d.servings;
    for (const i of recipeAmounts(r, d)) {
      grouped[i.foodId] ??= { foodId: i.foodId, grams: 0 };
      if (i.snapshot) grouped[i.foodId].snapshot = i.snapshot;
      grouped[i.foodId].grams += i.grams * scale;
    }
  }
  return Object.values(grouped).map((i) => ({ ...i, grams: Number(i.grams.toFixed(3)) }));
}
export function changeShoppingRecipe(state, recipes, id, servings) {
  if (!state.shopping.includes(id)) throw Error("清单已改变，请重新核对");
  state.shoppingServings ||= {};
  if (servings === "remove") state.shopping = state.shopping.filter((key) => key !== id);
  if (servings === "remove" || servings === "default") delete state.shoppingServings[id];
  else {
    if (!Number.isInteger(servings) || servings < 1 || servings > 12) throw Error("请核对份数");
    state.shoppingServings[id] = servings;
  }
  reconcileShoppingChecks(state, recipes);
}
export function checkShopping(state, foodId, checked, recipes) {
  const item = shoppingItems(state, recipes).find((i) => i.foodId === foodId);
  if (!item) throw Error("清单已改变，请重新核对");
  state.shoppingChecked ||= {};
  if (checked) state.shoppingChecked[foodId] = item.grams;
  else delete state.shoppingChecked[foodId];
}

export function reconcileShoppingChecks(state, recipes) {
  const checked = {};
  for (const { foodId, grams } of shoppingItems(state, recipes))
    if (state.shoppingChecked?.[foodId] === grams) checked[foodId] = grams;
  state.shoppingChecked = checked;
}

export function checkIngredient(state, recipeId, foodId, grams, checked) {
  state.ingredientChecks ||= {};
  state.ingredientChecks[recipeId] ||= {};
  if (checked) state.ingredientChecks[recipeId][foodId] = grams;
  else delete state.ingredientChecks[recipeId][foodId];
}
export function resetPreparationChecks(state, recipeId, recipes) {
  if (state.ingredientChecks) delete state.ingredientChecks[recipeId];
  if (state.shopping.includes(recipeId)) reconcileShoppingChecks(state, recipes);
}
