import test from "node:test";
import assert from "node:assert/strict";
import { addRecipePlan, planMealContext } from "../src/plan-state.js";
import { reviewLabels } from "../src/quick-log.js";
import { recipeAmounts } from "../src/preparation-state.js";
import { labelFood } from "../src/label-food.js";

test("recipe plans distinguish dates and meals but preserve an existing time and status", () => {
  const recipe = { id: "own-bowl", name: "香蕉酸奶碗" };
  const state = { plans: [] };
  const day = "2026-12-28";
  addRecipePlan(state, recipe, "a", day, "07:10");
  state.plans[0].skipped = true;
  addRecipePlan(state, recipe, "b", day, "07:30");
  addRecipePlan(state, recipe, "c", day, "12:00");
  addRecipePlan(state, recipe, "d", "2026-12-29", "07:30");
  assert.deepEqual(state.plans.map(planMealContext), [
    { date: day, meal: "早餐" },
    { date: day, meal: "午餐" },
    { date: "2026-12-29", meal: "早餐" },
  ]);
  assert.equal(state.plans[0].time, "07:10");
  assert.equal(state.plans[0].skipped, true);
});

test("a label correction scales once and never silently substitutes ml for grams", () => {
  const drink = {
    id: "custom-drink",
    title: "酸奶",
    date: "2026-12-26",
    basis: "100g",
    label: { energyUnit: "kcal", kcal: 120 },
    revision: "a",
  };
  const item = { foodId: drink.id, grams: 120, snapshot: labelFood(drink) };
  const current = { ...drink, revision: "b", label: { ...drink.label, kcal: 60 } };
  const { latest } = reviewLabels({ customFoods: [current] }, [item]);
  const [scaled] = recipeAmounts({ servings: 2 }, { servings: 3, ingredients: latest });
  assert.equal(scaled.grams, 180);
  assert.equal(scaled.snapshot.nutrients.kcal, 60);
  assert.equal(item.snapshot.nutrients.kcal, 120);
  for (const customFoods of [[], [{ ...current, basis: "100ml" }]]) {
    const review = reviewLabels({ customFoods }, [item]);
    assert.equal(review.latest[0], item);
    assert.ok(!review.changes[0].replacement);
  }
});
