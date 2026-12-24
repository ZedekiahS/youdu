import test from "node:test";
import assert from "node:assert/strict";
import { labelFood, energyMismatch, findLabelFood, labelFoodEntries } from "../src/label-food.js";
import { calculate } from "../src/nutrition-core.js";
import { searchCatalog } from "../src/catalog-core.js";
import { addMeal, reviseRecord, removeRecord, restoreRecord } from "../src/record-history.js";
import {
  migrateState,
  backupSnapshot,
  asNewProfile,
  packState,
  unpackState,
} from "../src/storage-core.js";
import { stampChanges, mergeProfiles } from "../src/sync-merge.js";

const biscuit = (patch = {}) => ({
  id: "custom-1",
  title: "苏打饼干",
  brand: "某牌 100 克装",
  date: "2026-12-20",
  basis: "serving",
  servingGrams: 25,
  revision: "label-a",
  label: {
    energyUnit: "kJ",
    kcal: 523,
    protein: 2.5,
    fat: 5,
    carbs: 17.5,
    fiber: null,
    sodium: 150,
  },
  ...patch,
});
const base = () =>
  migrateState({ version: 2, profileId: "p1", profile: { name: "我" }, meals: [] });
function edit(prev, fn, at) {
  const next = structuredClone(prev);
  fn(next);
  stampChanges(prev, next, at);
  return next;
}
const meal = (food, grams = 50) => ({
  id: "m1",
  title: food.name,
  meal: "加餐",
  date: "2026-12-20",
  items: [{ foodId: food.id, grams, revision: food.revision, snapshot: food }],
});

test("a per-serving kilojoule label converts exactly and keeps unlisted values missing", () => {
  const food = labelFood(biscuit());
  assert.ok(Math.abs(food.nutrients.kcal - 500) < 1e-9);
  assert.equal(food.nutrients.protein, 10);
  assert.equal(food.nutrients.fiber, null);
  const two = calculate([{ foodId: food.id, grams: 50, snapshot: food }]);
  assert.ok(Math.abs(two.kcal - 250) < 1e-9);
  assert.equal(two.sodium, 300);
  assert.deepEqual(two.missing, ["fiber"]);
  assert.equal(food.fields.kcal.derivation, "标签每份 25 克：523 千焦");
  const plain = labelFood(
    biscuit({ basis: "100g", servingGrams: null, label: { energyUnit: "kcal", kcal: 42, fat: 0 } }),
  );
  assert.equal(plain.nutrients.kcal, 42);
  assert.equal(plain.fields.fat.status, "reported-zero");
  assert.equal(plain.fields.protein.status, "missing");
});

test("impossible labels are refused and a kJ/kcal mix-up is pointed out", () => {
  const label = biscuit().label;
  for (const patch of [
    { servingGrams: null },
    { label: { ...label, kcal: null } },
    { label: { ...label, protein: -1 } },
    { label: { ...label, protein: 11, fat: 8, carbs: 8 } },
    { label: { ...label, energyUnit: "kcal" } },
    { title: " " },
    { id: "egg" },
  ])
    assert.throws(() => labelFood(biscuit(patch)));
  assert.equal(energyMismatch(labelFood(biscuit())), null);
  const mixed = { energyUnit: "kcal", kcal: 850, protein: 3, fat: 3, carbs: 40 };
  assert.ok(energyMismatch(labelFood(biscuit({ basis: "100g", label: mixed }))) > 0);
});

test("correcting or deleting a label food leaves meals already eaten unchanged", () => {
  const s = base();
  s.customFoods.push(biscuit());
  addMeal(s, meal(findLabelFood(s, "custom-1")));
  const before = structuredClone(s.meals);
  reviseRecord(s, "customFoods", "custom-1", {
    revision: "label-b",
    label: { ...biscuit().label, sodium: 200 },
  });
  assert.equal(findLabelFood(s, "custom-1").nutrients.sodium, 800);
  assert.deepEqual(s.meals, before);
  assert.equal(searchCatalog(labelFoodEntries(s.customFoods), "某牌").length, 1);
  removeRecord(s, "customFoods", "custom-1");
  assert.equal(findLabelFood(s, "custom-1"), undefined);
  assert.deepEqual(s.meals, before);
  restoreRecord(s, "customFoods", "custom-1");
  assert.equal(findLabelFood(s, "custom-1").revision, "label-b");
});

test("label foods survive storage and backup; a damaged one is refused", () => {
  const s = base();
  s.customFoods.push(biscuit(), biscuit({ id: "custom-2" }));
  addMeal(s, meal(findLabelFood(s, "custom-1")));
  removeRecord(s, "customFoods", "custom-2");
  assert.deepEqual(unpackState(packState(s)), s);
  const backup = { format: "youdu-backup", version: 2, state: backupSnapshot(s), files: [] };
  const { state } = asNewProfile(JSON.parse(JSON.stringify(backup)), "p2", () => "x");
  assert.equal(state.customFoods[0].ownerId, "p2");
  assert.deepEqual(findLabelFood(state, "custom-1"), findLabelFood(s, "custom-1"));
  assert.deepEqual(state.meals[0].items, s.meals[0].items);
  restoreRecord(state, "customFoods", "custom-2");
  backup.state.customFoods[0].label.fat = "5";
  assert.throws(() => asNewProfile(backup, "p3", () => "y"));
});

test("label foods sync both ways: additions, the newer correction, and deletion", () => {
  const a = edit(base(), (s) => s.customFoods.push(biscuit()), "T1");
  const b = mergeProfiles(base(), a, "T2").state;
  assert.equal(b.customFoods[0].title, "苏打饼干");
  const fixed = edit(
    b,
    (s) => reviseRecord(s, "customFoods", "custom-1", { brand: "新包装", revision: "label-b" }),
    "T3",
  );
  assert.equal(mergeProfiles(a, fixed, "T4").state.customFoods[0].brand, "新包装");
  const gone = edit(fixed, (s) => removeRecord(s, "customFoods", "custom-1", "T5"), "T5");
  const merged = mergeProfiles(a, gone, "T6").state;
  assert.equal(merged.customFoods.length, 0);
  assert.equal(merged.deletedRecords[0].kind, "customFoods");
});
