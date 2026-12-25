import test from "node:test";
import assert from "node:assert/strict";
import foods from "../src/foods.json" with { type: "json" };
import portions from "../src/household-portions.json" with { type: "json" };
import { matchesWords, searchCatalog } from "../src/catalog-core.js";
import { mealSlotNow } from "../src/day-clock.js";
import { removeRecord, restoreRecord } from "../src/record-history.js";
import { dropReportFiles, pendingReportWrites, retryReportWrites } from "../src/report-write.js";
import {
  backupSnapshot,
  migrateState,
  profileSnapshot,
  removeProfile,
  validateBackup,
} from "../src/storage-core.js";
import { remainingServings } from "../src/workflows.js";

const profile = (id, more = {}) =>
  migrateState({ version: 2, profileId: id, profile: { name: id }, meals: [], ...more });

test("the meal offered first follows the time of day", () => {
  const at = (hour) => mealSlotNow(new Date(2026, 11, 25, hour));
  assert.deepEqual([4, 5, 9, 10, 14, 15, 16, 17, 21, 22].map(at), [
    "加餐",
    "早餐",
    "早餐",
    "午餐",
    "午餐",
    "加餐",
    "加餐",
    "晚餐",
    "晚餐",
    "加餐",
  ]);
});

test("everyday words find the same dish, and plain ready-to-eat foods come first", () => {
  assert.ok(matchesWords("番茄炒蛋", "西红柿炒鸡蛋"));
  assert.ok(!matchesWords("番茄炒蛋", "土豆"));
  const food = (id, name, more) => ({
    id,
    name,
    originalName: id,
    category: "谷物与面食",
    kcal: 100,
    ...more,
  });
  const ids = searchCatalog(
    [
      food("unchecked", "米饭", { needsReview: true }),
      food("raw", "米饭（生）"),
      food("cooked", "米饭，熟"),
      food("common", "长粒白米饭", { common: true }),
    ],
    "米饭",
  ).map((f) => f.id);
  assert.equal(ids[0], "common");
  assert.ok(ids.indexOf("cooked") < ids.indexOf("raw"));
  assert.equal(ids.at(-1), "unchecked");
});

test("every household portion has a weight and a stated source", () => {
  for (const [id, list] of Object.entries(portions.foods)) {
    assert.ok(list.length, id);
    for (const p of list) {
      assert.ok(p.label && p.original && p.grams > 0, id);
      assert.match(portions.sources[p.source]?.url || "", /^https:/, id);
    }
  }
  assert.ok(foods.some((f) => f.id in portions.foods));
});

test("a deleted plan can be restored and survives a backup", () => {
  const plan = { id: "p", date: "2026-12-25", title: "散步", type: "habit", time: "19:00" };
  const state = profile("me", { plans: [plan] });
  removeRecord(state, "plans", "p");
  assert.equal(state.plans.length, 0);
  const { state: restored } = validateBackup({
    format: "youdu-backup",
    version: 2,
    state: backupSnapshot(state),
    files: [],
  });
  restoreRecord(restored, "plans", "p");
  assert.equal(restored.plans[0].title, "散步");
});

test("deleting a profile keeps the shared portions it ate and removes only its own files", async () => {
  const batch = { id: "b", servings: 3, items: [] },
    mine = profile("me", { batches: [structuredClone(batch)], reports: [{ id: "keep" }] }),
    other = profile("mum", {
      batches: [structuredClone(batch)],
      meals: [{ id: "m", batchId: "b", batchPortions: 1, items: [] }],
      reports: [{ id: "drop" }],
    });
  mine.otherProfiles = { mum: profileSnapshot(other) };
  assert.equal(remainingServings(mine, "b"), 2);

  const values = new Map(),
    blobs = new Set(["keep", "drop"]);
  let broken = true;
  const args = {
    ids: ["drop"],
    operationId: "op",
    key: "qa",
    getState: () => mine,
    storage: {
      get length() {
        return values.size;
      },
      key: (i) => [...values.keys()][i],
      getItem: (k) => values.get(k) || null,
      setItem: (k, v) => values.set(k, v),
      removeItem: (k) => values.delete(k),
    },
    store: async (mode, id) => {
      if (broken) throw Error("busy");
      blobs.delete(id);
    },
  };
  await assert.rejects(dropReportFiles({ ...args, persist: () => false }), /保持不变/);
  assert.equal(values.size, 0);
  assert.ok(mine.otherProfiles.mum);

  const persist = () => (removeProfile(mine, "mum"), true);
  assert.match(await dropReportFiles({ ...args, persist }), /重试/);
  assert.deepEqual(mine.otherProfiles, {});
  assert.equal(remainingServings(mine, "b"), 2);
  assert.equal(pendingReportWrites(args.storage, "qa").length, 1);
  broken = false;
  await retryReportWrites(args);
  assert.deepEqual([...blobs], ["keep"]);
  assert.equal(values.size, 0);
});
