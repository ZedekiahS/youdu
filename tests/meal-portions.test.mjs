import assert from "node:assert/strict";
import test from "node:test";
import { buildBackupFile } from "../src/backup-file.js";
import { recipePortion } from "../src/meal-sentence.js";
import { calculate } from "../src/nutrition-core.js";
import {
  removeRecord,
  restoreRecord,
  reviseRecord,
  undoRecordCorrection,
} from "../src/record-history.js";
import {
  asNewProfile,
  migrateState,
  packState,
  profileSnapshot,
  unpackState,
  validateBackup,
} from "../src/storage-core.js";
import { mergeProfiles } from "../src/sync-merge.js";
import foods from "../src/foods.json" with { type: "json" };
import recipeFoods from "../src/recipe-foods.json" with { type: "json" };
import recipes from "../src/recipes-extra.json" with { type: "json" };

const byId = Object.fromEntries([...foods, ...recipeFoods].map((f) => [f.id, f]));
const shrimp = recipes.find((r) => r.id === "shrimp-egg-fried-rice");
const fresh = () =>
  migrateState({ version: 2, profileId: "qa", profile: { name: "测试" }, meals: [] });
const meal = (id, items) => ({
  id,
  date: "2026-12-25",
  meal: "午餐",
  title: "虾仁蛋炒饭",
  quantityMethod: "估计",
  items: items.map((i) => ({ ...i, snapshot: byId[i.foodId], revision: byId[i.foodId].revision })),
});
const old = shrimp.ingredients.map(({ foodId }, i) => ({
  foodId,
  grams: [15.9, 6.2, 4.4, 3.1, 0.4, 0][i],
}));
const exportFile = async (s, snapshot) =>
  JSON.parse(await (await buildBackupFile(s, null, null, { snapshot })).text());

test("a small AI recipe keeps the full portion and sodium through export", async () => {
  const s = fresh();
  for (const grams of [0.1, 30, 35]) {
    const items = recipePortion(shrimp, grams);
    assert.ok(items.every((i) => i.grams > 0));
    assert.ok(Math.abs(items.reduce((n, i) => n + i.grams, 0) - grams) < 1e-10);
    assert.ok(
      Math.abs(
        calculate(items, byId).sodium - (calculate(shrimp.ingredients, byId).sodium * grams) / 681,
      ) < 1e-10,
    );
    s.meals.push(meal(String(grams), items));
  }
  assert.equal(validateBackup(await exportFile(s)).state.meals.length, 3);
});

test("old rounded portions survive backup, sync, deletion and undo without changing historical food evidence", async () => {
  const s = fresh();
  s.meals.push(
    meal("mixed", [{ foodId: "milk", grams: 120 }, ...old]),
    meal("deleted", old),
    meal("edited", old),
  );
  s.combos.push({ id: "combo", title: "炒饭", items: s.meals[0].items });
  for (const id of ["deleted", "edited"])
    reviseRecord(s, "meals", id, { items: meal(id, shrimp.ingredients).items });
  removeRecord(s, "meals", "deleted");
  const original = migrateState(unpackState(packState(s)));
  const backup = await exportFile(original);
  const recovered = asNewProfile(backup, "restored", () => assert.fail()).state;
  assert.deepEqual(recovered.meals.find((r) => r.id === "mixed").items, s.meals[0].items);
  const remote = validateBackup(await exportFile(original, profileSnapshot)).state;
  const merged = mergeProfiles(fresh(), remote).state;
  assert.deepEqual(merged.combos, s.combos);
  assert.equal(merged.deletedRecords.length, 1);
  assert.equal(mergeProfiles(merged, remote).state.meals.length, 2);
  for (const state of [merged, recovered]) {
    restoreRecord(state, "meals", "deleted");
    for (const id of ["deleted", "edited"]) {
      undoRecordCorrection(state, "meals", id);
      assert.deepEqual(state.meals.find((m) => m.id === id).items, meal(id, old).items);
    }
    assert.equal(validateBackup(await exportFile(state)).state.meals.length, 3);
  }
});

test("only an actual rounded recipe may have zero-weight ingredients", async () => {
  const s = fresh();
  for (const items of [
    [old.at(-1)],
    old.slice(1),
    old.map((i, n) => (n === 0 ? { ...i, grams: 360 } : i)),
    old.map((i) => ({ ...i, grams: -i.grams })),
  ]) {
    s.meals = [meal("invalid", items)];
    await assert.rejects(exportFile(s), /份量无效|快照与条目不符/);
  }
  s.meals = [meal("bad snapshot", old)];
  s.meals[0].items.at(-1).snapshot = byId.egg;
  await assert.rejects(exportFile(s), /快照/);
  s.meals = [];
  s.batches = [{ id: "batch", date: "2026-12-25", servings: 1, items: meal("batch", old).items }];
  await assert.rejects(exportFile(s), /快照与条目不符/);
});

test("a tiny old serving can round every ingredient to zero without losing the meal", async () => {
  const s = fresh();
  const chicken = recipes.find((r) => r.id === "chicken-broccoli-rice");
  const zeros = chicken.ingredients.map(({ foodId }) => ({ foodId, grams: 0 }));
  s.meals = [{ ...meal("tiny", zeros), title: chicken.name }];
  assert.deepEqual(validateBackup(await exportFile(s)).state.meals[0].items, s.meals[0].items);
  assert.ok(recipePortion(chicken, 0.1).every((i) => i.grams > 0));
});
