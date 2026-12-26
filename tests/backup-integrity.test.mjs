import test from "node:test";
import assert from "node:assert/strict";
import { backupEstimate, buildBackupFile, readBackupFiles } from "../src/backup-file.js";
import {
  asNewProfile,
  migrateState,
  profileSnapshot,
  validateBackup,
} from "../src/storage-core.js";
import { decodeOriginal } from "../src/report-files.js";

const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);
const encode = async (blob) => Buffer.from(await blob.arrayBuffer()).toString("base64");
const state = () =>
  migrateState({
    version: 2,
    profileId: "source",
    profile: { name: "测试" },
    meals: [],
    reports: [{ id: "r", name: "原件.png", type: "image/png", size: png.length }],
  });

test("v2 backup and sync reject same-length damage even when the image header is intact", async () => {
  const s = state();
  const original = new Blob([png], { type: "image/png" });
  for (const options of [{}, { snapshot: profileSnapshot, extra: { device: "电脑" } }]) {
    const file = await buildBackupFile(s, () => original, encode, options);
    assert.equal(file.size, backupEstimate(s, options).bytes);
    const data = await readBackupFiles([file]);
    const restored = asNewProfile(data, "restored", () => "copy");
    assert.equal(restored.state.reports[0].id, "copy");
    const { blob } = decodeOriginal(restored.files[0]);
    assert.deepEqual(Buffer.from(await blob.arrayBuffer()), png);
    const again = await buildBackupFile(restored.state, () => blob, encode, options);
    assert.equal(validateBackup(await readBackupFiles([again])).files[0].id, "copy");

    const damaged = Buffer.from(png);
    damaged[45] ^= 1;
    data.files[0].base64 = damaged.toString("base64");
    assert.throws(() => validateBackup(data), /校验.*原件.png/);
    assert.throws(() => asNewProfile(data, "damaged", () => "bad"), /校验.*原件.png/);
    data.files[0].base64 = png.toString("base64");
    delete data.fileCrc32.r;
    assert.throws(() => validateBackup(data), /校验/);
  }
});

test("legacy JSON originals without checksums still open, but a damaged PNG signature is refused before storage", () => {
  const s = state();
  const data = {
    format: "youdu-backup",
    version: 2,
    state: s,
    files: [{ id: "r", type: "image/png", name: "原件.png", base64: png.toString("base64") }],
  };
  const restore = () => asNewProfile(data, "restored", () => "copy").files.map(decodeOriginal);
  assert.equal(restore()[0].blob.size, png.length);
  const damaged = Buffer.from(png);
  damaged[0] ^= 1;
  data.files[0].base64 = damaged.toString("base64");
  assert.throws(restore, /损坏.*原件.png/);
  assert.equal(s.reports[0].id, "r");
});
