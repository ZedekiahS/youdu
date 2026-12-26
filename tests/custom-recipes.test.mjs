import test from "node:test";
import assert from "node:assert/strict";
import foods from "../src/foods.json" with { type: "json" };
import { labelFood } from "../src/label-food.js";
import { amountUnit, calculate, perServing, revisionOf } from "../src/nutrition-core.js";
import {
  checkShopping,
  recipeAmounts,
  resetPreparationChecks,
  shoppingItems,
} from "../src/preparation-state.js";
import {
  backupSnapshot,
  migrateState,
  profileSnapshot,
  switchProfile,
  validateBackup,
} from "../src/storage-core.js";
import { mergeProfiles, stampChanges } from "../src/sync-merge.js";

const egg = foods.find((f) => f.id === "egg");
const drink = labelFood({
  id: "custom-oat",
  title: "燕麦饮",
  basis: "100ml",
  revision: "oat-1",
  date: "2026-12-25",
  label: { energyUnit: "kcal", kcal: 60, protein: 3, fat: 2, carbs: 7, sodium: 40 },
});
const item = (snapshot, grams) => ({
  foodId: snapshot.id,
  grams,
  revision: revisionOf(snapshot),
  snapshot,
});
const profile = (id = "a") =>
  migrateState({ version: 2, profileId: id, profile: { name: id }, meals: [] });
const recipe = (id = "own-egg") => ({
  id,
  name: "燕麦蒸蛋",
  type: "自创菜谱",
  servings: 2,
  steps: ["拌匀", "蒸熟"],
  ingredients: [item(egg, 100), item(drink, 200)],
});

test("personal dishes keep measured units and accuracy through serving totals and shopping changes", () => {
  const state = profile();
  const r = recipe();
  state.customRecipes[r.id] = r;
  state.shopping.push(r.id);
  const whole = calculate(recipeAmounts(r));
  assert.equal(whole.kcal, 263);
  assert.equal(perServing(whole, 2).kcal, 131.5);
  assert.equal(whole.sodium, 222);
  assert.equal(whole.fiber, null);
  assert.deepEqual(
    shoppingItems(state, {}).map((i) => [i.grams, amountUnit(i.snapshot)]),
    [
      [100, "克"],
      [200, "毫升"],
    ],
  );
  checkShopping(state, egg.id, true, {});
  checkShopping(state, drink.id, true, {});
  r.ingredients[1].grams = 150.125;
  resetPreparationChecks(state, r.id, {});
  assert.deepEqual(state.shoppingChecked, { egg: 100 });
  assert.equal(recipeAmounts(r)[1].grams, 150.125);
  assert.equal(calculate(recipeAmounts(r)).kcal, calculate(r.ingredients).kcal);
});

test("personal recipes are isolated by profile and merge by identity, including archiving and restoring", () => {
  const left = profile(),
    right = profile();
  assert.deepEqual(left.customRecipes, {});
  left.customRecipes["own-egg"] = recipe();
  left.otherProfiles.b = profileSnapshot(profile("b"));
  const other = switchProfile(left, "b");
  assert.deepEqual(other.customRecipes, {});
  assert.deepEqual(switchProfile(other, "a").customRecipes, left.customRecipes);
  right.customRecipes["own-second"] = recipe("own-second");
  stampChanges(profile(), left, "T1");
  stampChanges(profile(), right, "T2");
  const both = mergeProfiles(left, right, "T3").state;
  assert.equal(Object.keys(both.customRecipes).length, 2);
  const edited = structuredClone(both);
  Object.assign(edited.customRecipes["own-egg"], { name: "清蒸蛋", archived: true });
  stampChanges(both, edited, "T4");
  const archive = mergeProfiles(right, edited, "T5").state;
  assert.deepEqual(archive.customRecipes, edited.customRecipes);
  const restored = structuredClone(archive);
  delete restored.customRecipes["own-egg"].archived;
  stampChanges(archive, restored, "T6");
  assert.deepEqual(
    mergeProfiles(edited, restored, "T7").state.customRecipes,
    restored.customRecipes,
  );
});

test("invalid personal recipes cannot replace a profile via backup or sync", () => {
  for (const change of [
    { id: "tomato-eggs" },
    { name: "  " },
    { steps: [{}] },
    { steps: [""] },
    { servings: 0 },
    { archived: "false" },
    { ingredients: [] },
    { ingredients: [item(egg, 0)] },
    { ingredients: [{ foodId: "egg", grams: 10 }] },
    { ingredients: [item(egg, 10), item(egg, 20)] },
    { ingredients: [{ ...item(egg, 1), foodId: drink.id }] },
  ]) {
    const broken = profile();
    broken.customRecipes["own-egg"] = { ...recipe(), ...change };
    stampChanges(profile(), broken, "T1");
    const backup = { format: "youdu-backup", version: 2, state: backupSnapshot(broken), files: [] };
    assert.throws(() => validateBackup(backup), /自创|自选/);
    assert.throws(() => mergeProfiles(profile(), broken), /自创|自选/);
  }
});
