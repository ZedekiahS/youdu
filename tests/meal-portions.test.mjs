import assert from "node:assert/strict";
import test from "node:test";
import { buildBackupFile } from "../src/backup-file.js";
import { recordFamilyPortion } from "../src/family-batches.js";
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
  switchProfile,
  unpackState,
  validateBackup,
} from "../src/storage-core.js";
import { mergeProfiles } from "../src/sync-merge.js";
import { portionItems, remainingServings } from "../src/workflows.js";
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

function sharedBatch() {
  const s = fresh();
  s.otherProfiles.member = { ...fresh(), profileId: "member", demo: false };
  const items = meal("batch", shrimp.ingredients).items;
  items.at(-1).grams = 0.1;
  s.batches.push({ id: "batch", date: "2026-12-25", servings: 3, items });
  for (const id of ["current", "edited", "deleted"])
    recordFamilyPortion(s, {
      member: "member",
      batchId: "batch",
      portion: 0.01,
      date: "2026-12-25",
      meal: "晚餐",
      id,
    });
  return switchProfile(s, "member");
}

test("a small family serving keeps even sub-milligram ingredients in export and sync", async () => {
  const s = sharedBatch();
  const salt = (0.1 * 0.01) / 3;
  assert.equal(s.meals[0].items.at(-1).grams, salt);
  assert.equal(remainingServings(s, "batch"), 2.97);
  for (const snapshot of [undefined, profileSnapshot])
    assert.equal((await exportFile(s, snapshot)).state.meals[0].items.at(-1).grams, salt);
});

function legacyBatch() {
  const s = sharedBatch();
  for (const m of s.meals) for (const i of m.items) i.grams = Number(i.grams.toFixed(3));
  s.combos.push({ id: "saved", originMealId: "edited", items: structuredClone(s.meals[1].items) });
  reviseRecord(s, "meals", "edited", {
    batchPortions: 1,
    items: portionItems(s.batches[0], 1),
  });
  removeRecord(s, "meals", "deleted");
  return s;
}

test("old family portions recover from their frozen batch, including corrections and saved combinations", async () => {
  const oldState = legacyBatch();
  const s = migrateState(unpackState(packState(oldState)));
  const expected = structuredClone(oldState.meals[0].items);
  assert.equal(expected.at(-1).grams, 0);
  expected.at(-1).grams = (0.1 * 0.01) / 3;
  assert.deepEqual(s.meals[0].items, expected);
  assert.deepEqual(s.combos[0].items, expected);
  assert.deepEqual(migrateState(s), s);
  const restored = asNewProfile(await exportFile(s), "restored", () => "new-batch").state;
  const remote = validateBackup(await exportFile(s, profileSnapshot)).state;
  const synced = mergeProfiles({ ...fresh(), profileId: s.profileId }, remote).state;
  for (const copy of [restored, synced]) {
    restoreRecord(copy, "meals", "deleted");
    undoRecordCorrection(copy, "meals", "edited");
    assert.equal(copy.meals.length, 3);
    for (const m of copy.meals) assert.deepEqual(m.items, expected);
    assert.equal(remainingServings(copy, copy.batches[0].id), 2.97);
    assert.equal(validateBackup(await exportFile(copy)).state.meals.length, 3);
  }
});

test("zeroes that cannot be traced to the same rounded serving stay invalid", async () => {
  for (const change of [
    (m) => (m.batchPortions = 1),
    (m) => (m.items[0].grams += 0.001),
    (m) => m.items.reverse(),
    (m) => (m.items.at(-1).snapshot = byId.egg),
    (m) => (m.items.at(-1).grams = -1),
  ]) {
    const s = legacyBatch();
    change(s.meals[0]);
    await assert.rejects(exportFile(s), /份量无效|快照与条目不符/);
  }
});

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
