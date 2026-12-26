import test from "node:test";
import assert from "node:assert/strict";
import { labelFood, findLabelFood, labelFoodEntries, MY_FOODS } from "../src/label-food.js";
import { amountUnit, calculate } from "../src/nutrition-core.js";
import { searchCatalog } from "../src/catalog-core.js";
import { amountFor } from "../src/meal-sentence.js";
import { addMeal, reviseRecord, removeRecord } from "../src/record-history.js";
import {
  migrateState,
  backupSnapshot,
  asNewProfile,
  packState,
  unpackState,
} from "../src/storage-core.js";
import { stampChanges, mergeProfiles } from "../src/sync-merge.js";

const drink = {
  id: "custom-drink",
  title: "燕麦饮",
  brand: "麦香",
  date: "2026-12-20",
  basis: "100ml",
  bottleMl: 500,
  revision: "label-a",
  label: { energyUnit: "kJ", kcal: 209.2, protein: 3, fat: 0, carbs: 9.5, sodium: 80 },
};
const item = (food, ml) => ({
  foodId: food.id,
  grams: ml,
  revision: food.revision,
  snapshot: food,
});
const base = () =>
  migrateState({ version: 2, profileId: "p1", profile: { name: "我" }, meals: [] });

test("liquid labels keep the printed unit from search and AI matching through meal calculation", () => {
  const food = labelFood(drink);
  const [match] = searchCatalog(
    labelFoodEntries([drink]),
    "麦香",
    MY_FOODS,
    "0-100",
    "本人按标签录入",
  );
  assert.equal(match.unit, "ml");
  assert.equal(amountUnit(food), "毫升");
  assert.equal(amountFor({ grams: 240, ml: 250 }, food), 250);
  assert.equal(amountFor({ grams: 240 }, food), "");
  assert.equal(food.fields.kcal.derivation, "标签每 100 毫升：209.2 千焦");
  const half = calculate([item(food, food.bottleMl / 2)]);
  assert.ok(Math.abs(half.kcal - 125) < 1e-9);
  assert.equal(half.protein, 7.5);
  assert.equal(half.fat, 0);
  assert.equal(half.sodium, 200);
  assert.deepEqual(half.missing, ["fiber"]);
  assert.equal(calculate([item(food, food.bottleMl)]).sodium, 400);
});

test("bottle volume is optional, positive, finite, and never applied to a mass label", () => {
  const unpackaged = labelFood({ ...drink, bottleMl: null });
  assert.equal(unpackaged.bottleMl, undefined);
  assert.equal(unpackaged.basisUnit, "ml");
  for (const bottleMl of [-5, 0, 10001, Infinity, "250"])
    assert.throws(() => labelFood({ ...drink, bottleMl }), /整瓶容量/);
  assert.throws(() => labelFood({ ...drink, basis: "100g" }), /整瓶容量/);
});

test("label edits and deletion sync without changing the original volumes in meals and recipes", () => {
  const first = base();
  first.customFoods.push(structuredClone(drink));
  const original = findLabelFood(first, drink.id);
  addMeal(first, {
    id: "m1",
    date: drink.date,
    meal: "早餐",
    title: drink.title,
    items: [item(original, 250)],
  });
  first.customRecipes = {
    "own-oat": {
      id: "own-oat",
      type: "自创菜谱",
      name: "冰燕麦饮",
      steps: [],
      servings: 2,
      ingredients: [item(original, 500)],
    },
  };
  stampChanges(base(), first, "T1");
  const second = mergeProfiles(base(), first, "T2").state;
  assert.equal(findLabelFood(second, drink.id).bottleMl, 500);
  assert.deepEqual(second.customRecipes, first.customRecipes);
  const corrected = structuredClone(second);
  reviseRecord(corrected, "customFoods", drink.id, {
    bottleMl: 330,
    label: { ...drink.label, sodium: 20 },
    revision: "label-b",
  });
  stampChanges(second, corrected, "T3");
  const merged = mergeProfiles(first, corrected, "T4").state;
  assert.equal(findLabelFood(merged, drink.id).bottleMl, 330);
  assert.equal(findLabelFood(merged, drink.id).nutrients.sodium, 20);
  const gone = structuredClone(merged);
  removeRecord(gone, "customFoods", drink.id, "T5");
  stampChanges(merged, gone, "T5");
  const synced = mergeProfiles(corrected, gone, "T6").state;
  assert.equal(synced.customFoods.length, 0);
  const backup = {
    format: "youdu-backup",
    version: 2,
    state: backupSnapshot(unpackState(packState(synced))),
    files: [],
  };
  const restored = asNewProfile(JSON.parse(JSON.stringify(backup)), "p2", () => "new").state;
  assert.deepEqual(restored.meals[0].items, [item(original, 250)]);
  assert.deepEqual(restored.customRecipes["own-oat"].ingredients, [item(original, 500)]);
  assert.equal(calculate(restored.meals[0].items).sodium, 200);
  backup.state.meals[0].items[0].snapshot.bottleMl = "500";
  assert.throws(() => asNewProfile(backup, "p3", () => "new"), /整瓶容量/);
});
