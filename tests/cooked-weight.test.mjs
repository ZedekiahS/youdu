import test from "node:test";
import assert from "node:assert/strict";
import { buildBackupFile } from "../src/backup-file.js";
import { recordFamilyPortion } from "../src/family-batches.js";
import { calculate, perServing } from "../src/nutrition-core.js";
import { finishCooking } from "../src/preparation-state.js";
import {
  addMeal,
  removeRecord,
  restoreRecord,
  reviseRecord,
  undoRecordCorrection,
} from "../src/record-history.js";
import {
  asNewProfile,
  migrateState,
  profileSnapshot,
  switchProfile,
  validateBackup,
} from "../src/storage-core.js";
import { mergeProfiles } from "../src/sync-merge.js";
import {
  cookedPortion,
  gramsForServings,
  remainingGrams,
  remainingServings,
} from "../src/workflows.js";

const date = "2026-01-12";
const fresh = (id) =>
  migrateState({ version: 2, profileId: id, profile: { name: id }, demo: false, meals: [] });
function prepared() {
  const s = fresh("self");
  s.otherProfiles.family = fresh("family");
  const items = [
    {
      foodId: "rice",
      grams: 200,
      snapshot: { id: "rice", basisUnit: "g", nutrients: { kcal: 300, sodium: 5 } },
    },
    {
      foodId: "milk",
      grams: 200,
      snapshot: { id: "milk", basisUnit: "ml", nutrients: { kcal: 50 } },
    },
  ];
  const batch = { id: "pot", recipeId: "own-a", date, servings: 3, cookedGrams: 701, items };
  finishCooking(s, batch.recipeId, batch);
  return { s, batch };
}
const meal = (batch, id, grams) => ({ id, date, meal: "午餐", ...cookedPortion(batch, grams) });
const family = (state, amount) =>
  recordFamilyPortion(state, {
    member: "family",
    batchId: "pot",
    date,
    meal: "午餐",
    id: "theirs",
    ...amount,
  });
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);

test("cooked grams scale the original ingredients and nutrition, including liquids and lower bounds", () => {
  const { s, batch } = prepared();
  assert.equal(s.meals.length, 0);
  const portion = cookedPortion(batch, 100);
  assert.equal(portion.batchUnit, "g");
  assert.equal(gramsForServings(batch, portion.batchPortions), 100);
  assert.equal(portion.items[1].snapshot.basisUnit, "ml");
  close(portion.items[1].grams, (200 * 100) / 701);
  const per100 = perServing(calculate(batch.items), batch.cookedGrams / 100);
  const intake = calculate(portion.items);
  close(intake.kcal, per100.kcal);
  assert.equal(intake.sodium, null);
  close(intake.partial.sodium, (10 * 100) / 701);
  assert.equal(intake.fiber, null);
  for (const amount of [0, -1, 701.01, NaN]) assert.throws(() => cookedPortion(batch, amount));
  delete batch.cookedGrams;
  assert.throws(() => cookedPortion(batch, 100));
  assert.equal(remainingGrams(s, "pot"), null);
  assert.equal(remainingServings(s, "pot"), 3);
});

test("a family can share, edit and recover all of a pot down to the last 0.01 gram", () => {
  const { s, batch } = prepared();
  addMeal(s, meal(batch, "mine", 500));
  family(s, { grams: 200.99 });
  assert.equal(remainingGrams(s, "pot"), 0.01);
  assert.throws(() => addMeal(s, meal(batch, "tooMuch", 0.02)), /份量不足/);
  addMeal(s, meal(batch, "last", 0.01));
  assert.equal(remainingGrams(s, "pot"), 0);
  const member = switchProfile(s, "family");
  assert.equal(remainingGrams(member, "pot", "theirs"), 200.99);
  assert.throws(
    () => reviseRecord(member, "meals", "theirs", cookedPortion(batch, 201)),
    /份量不足/,
  );
  reviseRecord(member, "meals", "theirs", cookedPortion(batch, 200));
  assert.equal(remainingGrams(member, "pot"), 0.99);
  undoRecordCorrection(member, "meals", "theirs");
  assert.equal(remainingGrams(member, "pot"), 0);
  removeRecord(member, "meals", "theirs");
  assert.equal(remainingGrams(member, "pot"), 200.99);
  restoreRecord(member, "meals", "theirs");
  assert.equal(remainingGrams(member, "pot"), 0);
});

test("portions and cooked grams coexist without leaving a fractional remainder", () => {
  const { s, batch } = prepared();
  family(s, { portion: 1 });
  const rest = remainingGrams(s, batch.id);
  close(rest, (701 * 2) / 3);
  assert.throws(() => addMeal(s, meal(batch, "tooMuch", 467.34)), /份量不足/);
  addMeal(s, meal(batch, "rest", rest));
  assert.equal(remainingGrams(s, batch.id), 0);
  close(
    calculate(s.meals[0].items).kcal + calculate(s.otherProfiles.family.meals[0].items).kcal,
    700,
  );
});

test("backup, independent restore and sync keep the family's exact weight reserved", async () => {
  const { s, batch } = prepared();
  addMeal(s, meal(batch, "mine", 400.25));
  family(s, { grams: 299.75 });
  const file = JSON.parse(await (await buildBackupFile(s)).text());
  const restored = asNewProfile(file, "copy", () => "copy-pot").state;
  assert.equal(restored.meals[0].batchId, "copy-pot");
  assert.equal(remainingGrams(restored, "copy-pot"), 1);
  assert.throws(() => addMeal(restored, meal(restored.batches[0], "extra", 1.01)), /份量不足/);
  file.state.batches[0].cookedGrams = 0;
  assert.throws(() => validateBackup(file), /制作日期或份量/);
  const desktop = profileSnapshot(s);
  const sent = mergeProfiles(desktop, fresh("self"), "T1", [s.otherProfiles.family]).state;
  const phone = mergeProfiles(fresh("self"), sent, "T2").state;
  assert.equal(remainingGrams(phone, batch.id), 1);
  addMeal(phone, meal(batch, "last", 1));
  assert.equal(remainingGrams(mergeProfiles(sent, phone, "T3").state, batch.id), 0);
  addMeal(sent, meal(batch, "conflict", 0.01));
  assert.throws(() => mergeProfiles(sent, phone, "T4"), /超过本次制作/);
});
