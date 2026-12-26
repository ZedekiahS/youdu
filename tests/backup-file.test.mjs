import assert from "node:assert/strict";
import test from "node:test";
import { buildBackupFile, checkBackupSize, MAX_BACKUP_BYTES } from "../src/backup-file.js";
import { migrateState, asNewProfile, validateBackup } from "../src/storage-core.js";

const fresh = () =>
  migrateState({ version: 2, profileId: "qa", profile: { name: "测试" }, meals: [] });
const encode = async (blob) => Buffer.from(await blob.arrayBuffer()).toString("base64");

test("a backup of 101 originals imports with their bytes and new report IDs intact", async () => {
  const s = fresh(),
    originals = new Map();
  for (let i = 0; i < 101; i++) {
    const id = "file-" + i,
      name = "测试 " + i + ".pdf",
      blob = new Blob(["QA report " + i]);
    s.reports.push({ id, name, size: blob.size, type: "application/pdf" });
    originals.set(id, blob);
  }
  const pack = await buildBackupFile(s, (id) => originals.get(id), encode);
  let n = 0;
  const restored = asNewProfile(JSON.parse(await pack.text()), "new-owner", () => String(++n));
  assert.equal(restored.state.reports.length, 101);
  for (const [i, report] of restored.state.reports.entries()) {
    assert.equal(restored.files[i].id, report.id);
    assert.equal(Buffer.from(restored.files[i].base64, "base64").toString(), "QA report " + i);
  }
});

test("restore, sync and export reject a truncated original even with valid base64", async () => {
  const s = fresh(),
    original = new Blob([new Uint8Array(25)], { type: "image/png" });
  s.reports = [{ id: "r", name: "检查.png", size: original.size, type: original.type }];
  const pack = JSON.parse(await (await buildBackupFile(s, () => original, encode)).text());
  pack.files[0].base64 = pack.files[0].base64.slice(0, 32); // 24 intact bytes
  const mismatch = /大小.*检查\.png/;
  assert.throws(() => validateBackup(pack), mismatch);
  assert.throws(() => asNewProfile(pack, "new", () => "copy"), mismatch);
  await assert.rejects(
    buildBackupFile(s, () => original.slice(0, 24), encode),
    mismatch,
  );
  pack.files[0].base64 = await encode(original);
  pack.files[0].type = "image/jpeg";
  assert.throws(() => validateBackup(pack), /类型.*检查\.png/);
});

test("restoring a legacy report without size or type fills only the restored metadata", async () => {
  const state = fresh();
  state.reports = [{ id: "r", name: "旧报告.pdf" }];
  const files = [{ id: "r", type: "application/pdf", base64: "QQ==" }];
  const restored = asNewProfile(
    { format: "youdu-backup", version: 2, state, files },
    "n",
    () => "r2",
  );
  assert.equal(restored.state.reports[0].size, 1);
  assert.equal(restored.state.reports[0].type, files[0].type);
  assert.deepEqual(state.reports, [{ id: "r", name: "旧报告.pdf" }]);
  const backup = await buildBackupFile(restored.state, () => new Blob(["A"]), encode);
  assert.equal(JSON.parse(await backup.text()).files[0].base64, files[0].base64);
});

test("both directions honor 120 MiB and reject an oversized original before encoding", async () => {
  assert.doesNotThrow(() => checkBackupSize(MAX_BACKUP_BYTES));
  assert.throws(() => checkBackupSize(MAX_BACKUP_BYTES + 1), /120 MiB/);
  const s = fresh();
  s.reports = [{ id: "file", name: "份量测试.pdf", type: "application/pdf" }];
  let encoded = false;
  await assert.rejects(
    buildBackupFile(
      s,
      () => ({ size: (MAX_BACKUP_BYTES * 3) / 4 }),
      () => {
        encoded = true;
      },
    ),
    /120 MiB/,
  );
  assert.equal(encoded, false);
  await assert.rejects(
    buildBackupFile(s, () => null, encode),
    /未找到报告原件/,
  );
  const maxOriginal = new Blob([new Uint8Array(15 * 1024 * 1024)]);
  const pack = await buildBackupFile(s, () => maxOriginal, encode);
  const restored = asNewProfile(JSON.parse(await pack.text()), "new", () => "new-file");
  assert.equal(Buffer.from(restored.files[0].base64, "base64").length, maxOriginal.size);
});

test("legacy blank pending fields remain explicitly unknown across export, restore and recoverable history", async () => {
  const s = fresh(),
    record = {
      id: "pending",
      date: "2026-10-01",
      meal: "晚餐",
      title: "  ",
      amountText: "\t",
      note: "包装上的原文",
    };
  s.pendingMeals = [record];
  s.deletedRecords = [
    {
      kind: "pendingMeals",
      record: { ...record, id: "removed", corrections: [{ before: { ...record, id: "removed" } }] },
    },
  ];
  const pack = await buildBackupFile(s, () => null, encode);
  const { state } = asNewProfile(JSON.parse(await pack.text()), "new", () => "file");
  for (const r of [
    state.pendingMeals[0],
    state.deletedRecords[0].record,
    state.deletedRecords[0].record.corrections[0].before,
  ]) {
    assert.equal(r.title, "未注明食品名称");
    assert.equal(r.amountText, "未注明份量");
    assert.equal(r.note, "包装上的原文");
  }
  assert.equal(state.meals.length, 0);
  assert.equal(record.title, "  ");
  s.pendingMeals[0].date = "2026-02-31";
  await assert.rejects(
    buildBackupFile(s, () => null, encode),
    /无效/,
  );
});
