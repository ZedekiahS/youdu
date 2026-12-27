import assert from "node:assert/strict";
import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { build, createFilter, isFileLoadingAllowed, normalizePath, resolveConfig } from "vite";
import config from "../vite.config.mjs";

test("dev watch exclusions cover backup downloads and preserve source files", () => {
  const included = createFilter(null, config.server.watch?.ignored);
  for (const file of [
    "youdu-2026-12-01.backup.json",
    "youdu-2026-12-27-070503.backup.json",
    "downloads/youdu-2026-12-27-070503.backup.json.crdownload",
    "downloads/youdu-2026-12-26-1-of-2.youdu",
    "downloads/youdu-2026-12-01.backup (1).json",
    "downloads/Unconfirmed 42.crdownload",
    "downloads/youdu-2026-12-01.backup.json.part",
    "downloads/youdu-raw-storage-2026-12-05.json",
  ]) {
    assert.equal(included(file), false, file);
  }
  for (const file of ["src/Personal.jsx", "src/foods.json", "downloads/catalog.json"]) {
    assert.equal(included(file), true, file);
  }
});

test("private downloads stay outside Vite file access and the built public assets", async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), "youdu-public-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const options = { ...config, root, configFile: false, logLevel: "silent" };
  const resolved = await resolveConfig(options, "serve");
  const privateFiles = [
    "sample.backup.json",
    "youdu-2026-12-26-2-of-2.youdu",
    "sample.backup (12).json",
    "Unconfirmed 1.crdownload",
    "sample.backup.json.part",
    "youdu-raw-storage-2026-12-05.json",
  ];
  for (const name of [...privateFiles, ".env.local", "key.pem", ".git/config"]) {
    assert.equal(isFileLoadingAllowed(resolved, normalizePath(path.join(root, name))), false, name);
  }
  assert.equal(
    isFileLoadingAllowed(resolved, normalizePath(path.join(root, "catalog.json"))),
    true,
  );

  const assets = path.join(root, "public", "data");
  await mkdir(assets, { recursive: true });
  await writeFile(path.join(root, "index.html"), "<title>Test</title>");
  await writeFile(path.join(root, "public", "index.html"), "static fixture");
  for (const name of [...privateFiles, "catalog.json"])
    await writeFile(path.join(assets, name), "{}");
  await build(options);
  const built = path.join(root, "dist", "client", "data");
  assert.deepEqual(await readdir(built), ["catalog.json"]);
  assert.equal(await readFile(path.join(built, "catalog.json"), "utf8"), "{}");
  assert.match(
    await readFile(path.join(built, "..", "index.html"), "utf8"),
    /<title>Test<\/title>/,
  );
});
