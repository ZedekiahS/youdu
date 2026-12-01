import assert from "node:assert/strict";
import test from "node:test";
import { createFilter } from "vite";
import config from "../vite.config.mjs";

test("dev watch exclusions cover backup downloads and preserve source files", () => {
  const included = createFilter(null, config.server.watch?.ignored);
  for (const file of [
    "youdu-2026-12-01.backup.json",
    "downloads/youdu-2026-12-01.backup (1).json",
    "downloads/Unconfirmed 42.crdownload",
    "downloads/youdu-2026-12-01.backup.json.part",
  ]) {
    assert.equal(included(file), false, file);
  }
  for (const file of ["src/Personal.jsx", "src/foods.json", "downloads/catalog.json"]) {
    assert.equal(included(file), true, file);
  }
});
