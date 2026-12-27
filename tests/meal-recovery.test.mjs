import test from "node:test";
import assert from "node:assert/strict";
import { localDate } from "../src/day-clock.js";
import { addDays } from "../src/weekly-report.js";
import {
  migrateState,
  backupSnapshot,
  validateBackup,
  asNewProfile,
  profileSnapshot,
} from "../src/storage-core.js";
import { stampChanges, mergeProfiles } from "../src/sync-merge.js";
import { copyMealSlot } from "../src/quick-log.js";
import { reviseRecord, removeRecord, restoreRecord } from "../src/record-history.js";
import { supplementBatch, cookingProgress } from "../src/preparation-state.js";
import { recordFamilyPortion } from "../src/family-batches.js";
import { remainingServings, remainingGrams, portionItems } from "../src/workflows.js";

const today = localDate(),
  yesterday = addDays(today, -1),
  tomorrow = addDays(today, 1);
const create = (id) =>
  migrateState({ version: 2, profileId: id, profile: { name: id }, meals: [] });
const backup = (s) => ({ format: "youdu-backup", version: 2, state: backupSnapshot(s), files: [] });
const items = [
  { foodId: "egg", grams: 200, snapshot: { id: "egg", name: "鸡蛋", nutrients: { kcal: 143 } } },
];

test("new future copies are blocked, old copies can be recovered, corrected, synced and restored with history", () => {
  const a = create("a");
  a.meals.push({ id: "one", title: "鸡蛋", date: today, meal: "早餐", items });
  const copy = { from: today, to: tomorrow, slot: "早餐", makeId: () => "future" };
  assert.throws(() => copyMealSlot(a, copy), /不能晚于今天/);
  assert.throws(() => copyMealSlot(a, { ...copy, to: "2025-02-31" }), /核对摄入日期/);
  assert.equal(a.meals.length, 1);
  a.meals.push({ ...a.meals[0], date: tomorrow, id: "future", copiedFrom: "one" });
  const b = validateBackup(backup(a)).state;
  removeRecord(b, "meals", "future");
  const deleted = validateBackup(backup(b)).state;
  restoreRecord(deleted, "meals", "future");
  reviseRecord(deleted, "meals", "future", { date: yesterday });
  stampChanges(a, deleted);
  const synced = mergeProfiles(a, deleted).state;
  const restored = asNewProfile(backup(synced), "independent", () => "new").state;
  const corrected = restored.meals.find((m) => m.id === "future");
  assert.equal(corrected.date, yesterday);
  assert.equal(corrected.corrections[0].before.date, tomorrow);
  assert.equal(corrected.copiedFrom, "one");
  assert.deepEqual(corrected.items, items);
  assert.equal(restored.meals.length, 2);
});

test("cooking draft date and weight survive backup, restoration and sync without inventing values for old drafts", () => {
  const a = create("a");
  a.cookingDrafts.egg = cookingProgress(a, "egg", "pot");
  const b = structuredClone(a);
  Object.assign(b.cookingDrafts.egg, { step: 2, cookedDate: yesterday, cookedWeight: "500.5" });
  stampChanges(a, b);
  const synced = mergeProfiles(a, b).state;
  const restored = asNewProfile(backup(synced), "independent", () => "new").state;
  const progress = cookingProgress(restored, "egg", "other");
  assert.equal(progress.step, 2);
  assert.equal(progress.cookedDate, yesterday);
  assert.equal(progress.cookedWeight, "500.5");
  assert.equal(validateBackup(backup(a)).state.cookingDrafts.egg.cookedWeight, undefined);
  b.cookingDrafts.egg.cookedWeight = {};
  assert.throws(() => validateBackup(backup(b)), /做菜进度/);
});

test("supplementing a previously shared pot preserves all historical shares, remaining weight and independent backups", () => {
  const a = create("a");
  const pot = { id: "pot", ownerId: "a", title: "蒸蛋", date: today, servings: 2, items };
  a.batches.push(pot);
  a.meals.push({
    id: "self",
    date: today,
    meal: "早餐",
    title: pot.title,
    batchId: pot.id,
    batchPortions: 0.5,
    items: portionItems(pot, 0.5),
  });
  const b = (a.otherProfiles.b = create("b"));
  const family = {
    id: "other",
    member: "b",
    date: today,
    meal: "早餐",
    batchId: pot.id,
    portion: 0.5,
  };
  recordFamilyPortion(a, family);
  const before = structuredClone(a);
  assert.equal(remainingServings(a, pot.id), 1);
  assert.throws(() => supplementBatch(b, pot.id, yesterday, 500), /只能补录自己/);
  assert.throws(() => supplementBatch(a, pot.id, tomorrow, 500), /补录日期/);
  assert.throws(() => supplementBatch(a, pot.id, yesterday, 500.08), /最多一位小数/);
  supplementBatch(a, pot.id, yesterday, 500);
  assert.throws(() => supplementBatch(a, pot.id, yesterday, 600), /只能补录自己/);
  assert.equal(remainingServings(a, pot.id), 1);
  assert.equal(remainingGrams(a, pot.id), 250);
  assert.deepEqual(a.meals, before.meals);
  assert.deepEqual(b, before.otherProfiles.b);
  stampChanges(before, a);
  const sync = mergeProfiles(profileSnapshot(before), profileSnapshot(a), undefined, [b]).state;
  assert.equal(sync.batches[0].cookedGrams, 500);
  const independent = asNewProfile(backup(a), "restored", () => "detached").state;
  assert.equal(remainingGrams(independent, "detached"), 250);
  const more = { ...family, id: "later", date: yesterday, meal: "午餐", grams: 100 };
  assert.throws(() => recordFamilyPortion(a, { ...more, grams: 300 }), /可记录份量不足/);
  assert.equal(b.batches[0].cookedGrams, undefined);
  recordFamilyPortion(a, more);
  assert.equal(remainingGrams(a, pot.id), 150);
  assert.equal(validateBackup(backup(b)).state.batches[0].date, yesterday);
  assert.equal(validateBackup(backup(b)).state.batches[0].cookedGrams, 500);
  assert.equal(remainingGrams(validateBackup(backup(a)).state, pot.id), 150);
});
