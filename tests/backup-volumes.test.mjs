import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import http from "node:http";
import {
  migrateState,
  asNewProfile,
  validateBackup,
  profileSnapshot,
} from "../src/storage-core.js";
import {
  buildBackupFile,
  buildVolumes,
  readVolumes,
  readBackupFiles,
  backupEstimate,
  MAX_BACKUP_BYTES,
} from "../src/backup-file.js";
import { decodeOriginal } from "../src/report-files.js";
import { VOLUME_TYPE, crc32 } from "../src/volume-format.js";
import { lanSyncRelay } from "../scripts/lan-sync-relay.mjs";
import { indicatorSeries } from "../src/report-management.js";
const day = "2026-12-01";

function testReports() {
  const s = migrateState({
    version: 2,
    profileId: "test",
    profile: { name: "测试档案" },
    meals: [],
  });
  const files = new Map();
  for (let i = 0; i < 3; i++) {
    const id = "file" + i,
      type = i ? "image/png" : "application/pdf";
    const blob = new Blob([Uint8Array.from({ length: 1800 + i }, (_, n) => (n + i) % 256)], {
      type,
    });
    files.set(id, blob);
    s.reports.push({ id, date: day, type, size: blob.size, name: "样本" + i });
    s.indicators.push({
      id: "i" + i,
      reportId: id,
      date: day,
      name: "测试值",
      unit: "U",
      value: 20 + i,
      comparator: "=",
    });
  }
  s.recipeEdits = { new: { name: "不导出的草稿" } };
  return { s, read: (id) => files.get(id) };
}
test("the estimate includes UTF-8 metadata, base64 padding and a new original", async () => {
  const { s, read } = testReports();
  const part = s.reports.pop();
  const estimate = backupEstimate(s, { added: part });
  s.reports.push(part);
  const blob = await buildBackupFile(s, read, async (b) =>
    Buffer.from(await b.arrayBuffer()).toString("base64"),
  );
  assert.equal(estimate.bytes, blob.size);
  assert.equal(JSON.parse(await blob.text()).state.recipeEdits, undefined);
  const report = { ...part, size: 15 * 1024 * 1024 };
  s.reports = Array.from({ length: 6 }, (_, i) => ({ ...report, id: String(i) }));
  assert.ok(backupEstimate(s).bytes > MAX_BACKUP_BYTES);
  assert.equal(backupEstimate(s).volumes, 2);
  assert.equal(crc32(Buffer.from("123456789")), 0xcbf43926);
});
test("out-of-order volumes restore exact bytes, names, types and indicator links, with fresh IDs", async () => {
  const { s, read } = testReports();
  const parts = await buildVolumes(s, read, { setId: "set", partSize: 1730 });
  assert.ok(parts.length >= 3);
  const decoded = await readBackupFiles([...parts].reverse());
  let i = 0;
  const restored = asNewProfile(decoded, "recovered", () => "new" + i++);
  assert.equal(restored.state.recipeEdits, undefined);
  for (const [index, r] of restored.state.reports.entries()) {
    const original = read(s.reports[index].id);
    assert.equal(r.id, "new" + index);
    assert.equal(restored.state.indicators[index].reportId, r.id);
    const file = decodeOriginal(restored.files[index]);
    assert.equal(file.id, r.id);
    assert.equal(file.blob.type, original.type);
    assert.deepEqual(await file.blob.arrayBuffer(), await original.arrayBuffer());
  }
  assert.equal(s.reports[0].id, "file0");
  assert.equal(s.recipeEdits.new.name, "不导出的草稿");
});
test("missing, mixed, duplicate, damaged volumes and incomplete sources are rejected", async () => {
  const { s, read } = testReports();
  const a = await buildVolumes(s, read, { setId: "a", partSize: 2048 });
  const b = await buildVolumes(s, read, { setId: "b", partSize: 2048 });
  await assert.rejects(readVolumes(a.slice(1)), /全部分卷/);
  await assert.rejects(readVolumes([b[0], ...a.slice(1)]), /不同备份/);
  await assert.rejects(readVolumes([a[1], ...a.slice(1)]), /重复/);
  const bad = new Blob([a[0].slice(0, -2), "XX"]);
  await assert.rejects(readVolumes([bad, ...a.slice(1)]), /损坏/);
  await assert.rejects(readVolumes([a[0].slice(0, -1), ...a.slice(1)]), /损坏/);
  const renumber = async (part, from, to) => {
    const bytes = Buffer.from(await part.arrayBuffer());
    const pos = bytes.indexOf('"index":' + from);
    assert.ok(pos > 0);
    bytes.write('"index":' + to, pos);
    return new Blob([bytes]);
  };
  await assert.rejects(
    readVolumes([await renumber(a[0], 0, 1), await renumber(a[1], 1, 0), ...a.slice(2)]),
    /损坏/,
  );
  await assert.rejects(
    buildVolumes(s, () => null, { setId: "a" }),
    /未找到/,
  );
  await assert.rejects(
    buildVolumes(s, () => read("file0"), { setId: "a" }),
    /大小不符|结构无效/,
  );
});
test("multi-report comparisons keep inequalities, order dates and separate units", () => {
  const { s } = testReports();
  s.indicators[1].unit = "mU";
  s.indicators[0].date = "2026-11-01";
  s.indicators[0].comparator = "<";
  const series = indicatorSeries(s.indicators);
  assert.equal(series.length, 1);
  assert.deepEqual(
    series[0].rows.map((r) => r.id),
    ["i2", "i0"],
  );
  assert.equal(series[0].rows[1].comparator, "<");
  assert.deepEqual(indicatorSeries(s.indicators.slice(0, 2)), []);
});
test("binary LAN copies survive restart, stale writes, corrupt requests and a return to JSON", async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), "youdu-binary-test-"));
  let handler;
  const restart = () =>
    lanSyncRelay(
      {
        middlewares: {
          use: (p, fn) => {
            handler = fn;
          },
        },
      },
      { code: "123456", dir },
    );
  restart();
  const server = http.createServer((req, res) => handler(req, res));
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(async () => {
    await new Promise((r) => server.close(r));
    await rm(dir, { recursive: true, force: true });
  });
  const { s, read } = testReports();
  const [part] = await buildVolumes(s, read, {
    setId: "a",
    forSync: true,
    snapshot: profileSnapshot,
  });
  const call = (method, body, headers = {}) =>
    fetch("http://127.0.0.1:" + server.address().port + "/profiles/test?space=qa", {
      method,
      body,
      headers: { "x-youdu-sync-code": "123456", "x-youdu-volume": "1", ...headers },
    });
  const client = "a".repeat(36),
    upload = "b".repeat(36);
  assert.equal(
    (
      await call("PUT", part, {
        "x-youdu-base": "none",
        "x-youdu-client": client,
        "x-youdu-upload": upload,
      })
    ).status,
    200,
  );
  restart();
  assert.equal((await call("GET", null, { "x-youdu-volume": "0" })).status, 426);
  const first = await call("GET", null, { "x-youdu-client": client });
  const version = first.headers.get("x-youdu-version");
  assert.equal(first.headers.get("x-youdu-receipt"), upload);
  assert.equal(first.headers.get("content-type"), VOLUME_TYPE);
  const readback = validateBackup(await readVolumes([await first.blob()], { forSync: true }));
  assert.equal(readback.files.length, 3);
  assert.deepEqual(await readback.files[2].blob.arrayBuffer(), await read("file2").arrayBuffer());
  assert.equal((await call("PUT", part, { "x-youdu-base": "none" })).status, 409);
  assert.equal(
    (await call("PUT", part.slice(0, -1, VOLUME_TYPE), { "x-youdu-base": version })).status,
    400,
  );
  assert.equal((await call("GET")).headers.get("x-youdu-version"), version);
  const json = await buildBackupFile(s, read, async (b) =>
    Buffer.from(await b.arrayBuffer()).toString("base64"),
  );
  assert.equal((await call("PUT", json, { "x-youdu-base": version })).status, 200);
  restart();
  assert.equal(validateBackup(await (await call("GET")).json()).files.length, 3);
});
