import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { nameFor, nameStatus } from "../src/catalog-core.js";
import { tfdaCatalogEntry } from "../src/tfda-core.js";
import {
  compactChineseNames,
  compactEnglishNames,
  searchNameFor,
  tfdaSearchEntry,
} from "../src/search-names.js";

const read = (path) => JSON.parse(readFileSync(new URL("../" + path, import.meta.url)));
const zh = read("public/data/sr-legacy/names-zh.json"),
  en = read("public/data/tfda/names-en.json"),
  rows = read("public/data/sr-legacy/index.json"),
  tfda = read("public/data/tfda/index.json");

test("compact search names are exactly derived from the full name tables", () => {
  assert.deepEqual(read("public/data/sr-legacy/names-zh-search.json"), compactChineseNames(zh));
  assert.deepEqual(read("public/data/tfda/names-en-search.json"), compactEnglishNames(en));
});

test("food list entries from compact names match those from the full tables", () => {
  const compactZh = compactChineseNames(zh),
    compactEn = compactEnglishNames(en);
  for (const row of rows) {
    const full = nameFor(row, zh),
      compact = searchNameFor(row, compactZh);
    assert.equal(compact.name, full.name);
    assert.equal(nameStatus(compact), nameStatus(full));
    assert.equal(compact.notes[0] || "", full.notes?.[0] || "");
  }
  for (const entry of tfda)
    assert.deepEqual(tfdaSearchEntry(entry, compactEn), tfdaCatalogEntry(entry, en));
  const wrong = { ...tfda[0], originalName: "不同的食品" };
  assert.throws(() => tfdaSearchEntry(wrong, compactEn), /身份不匹配/);
});
