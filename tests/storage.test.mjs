import test from "node:test";
import assert from "node:assert/strict";
import foods from "../src/foods.json" with { type: "json" };
import { migrateState, packState, unpackState, validateBackup } from "../src/storage-core.js";
import { backupDue } from "../src/backup-reminder.js";

const item = (food, grams) => ({ foodId: food.id, grams, revision: food.revision, snapshot: food });
function diary(days) {
  const meals = [];
  for (let d = 0; d < days; d++)
    for (const meal of ["早餐", "午餐", "晚餐", "加餐"])
      meals.push({
        id: `m-${d}-${meal}`,
        date: `2026-01-${String((d % 28) + 1).padStart(2, "0")}`,
        meal,
        title: "测试餐",
        items: [item(foods[0], 100), item(foods[1], 50), item(foods[2], 30)],
      });
  return migrateState({ version: 2, profileId: "p", profile: { name: "测试" }, meals });
}

test("local storage keeps each food snapshot once and restores identical records", () => {
  const state = diary(30);
  state.meals[0].corrections = [{ before: structuredClone(state.meals[0]), changedAt: "x" }];
  const plain = JSON.stringify(state),
    packed = packState(state);
  assert.ok(packed.length * 8 < plain.length, `packed ${packed.length} vs plain ${plain.length}`);
  const restored = unpackState(packed);
  assert.deepEqual(restored, JSON.parse(plain));
  restored.meals[1].items[0].snapshot.name = "changed";
  assert.notEqual(restored.meals[2].items[0].snapshot.name, "changed", "snapshots are not shared");
});

test("earlier plain storage still loads, and a damaged packed store is refused", () => {
  const state = diary(1);
  assert.deepEqual(unpackState(JSON.stringify(state)), JSON.parse(JSON.stringify(state)));
  const broken = JSON.parse(packState(state));
  broken.snapshots = [];
  assert.throws(() => unpackState(JSON.stringify(broken)), /快照缺失/);
});

test("backups whose text fields are not text are refused before they can break rendering", () => {
  const base = () => structuredClone(diary(1));
  const reject = (mutate) => {
    const state = base();
    mutate(state);
    assert.throws(() => validateBackup({ format: "youdu-backup", version: 2, state, files: [] }));
  };
  reject((s) =>
    s.plans.push({ id: "x", date: "2026-01-01", time: "10:00", type: "habit", title: {} }),
  );
  reject((s) => (s.meals[0].title = ["x"]));
  reject((s) => (s.profile.goal = { a: 1 }));
  reject((s) => (s.water["2026-01-01"] = "a lot"));
  reject((s) => (s.chats.general = { draft: "" }));
  assert.ok(validateBackup({ format: "youdu-backup", version: 2, state: base(), files: [] }));
});

test("personal profiles are reminded to export a backup; demo profiles are not", () => {
  const s = diary(1);
  s.demo = false;
  assert.equal(backupDue(s, "2026-01-03"), false);
  assert.equal(backupDue(s, "2026-01-09"), true);
  s.lastBackupAt = "2026-01-08T00:00:00Z";
  assert.equal(backupDue(s, "2026-01-09", Date.parse("2026-01-09")), false);
  assert.equal(backupDue(s, "2026-01-30", Date.parse("2026-01-30")), true);
  s.demo = true;
  assert.equal(backupDue(s, "2026-01-30", Date.parse("2026-01-30")), false);
});
