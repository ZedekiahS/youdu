#!/usr/bin/env node
// Rebuild the compact search-name files after any name table changes:
//   node scripts/build-search-names.mjs
import { readFileSync, writeFileSync } from "node:fs";
import { compactChineseNames, compactEnglishNames } from "../src/search-names.js";

const read = (path) => JSON.parse(readFileSync(new URL("../" + path, import.meta.url)));
const write = (path, data) =>
  writeFileSync(new URL("../" + path, import.meta.url), JSON.stringify(data) + "\n");
write(
  "public/data/sr-legacy/names-zh-search.json",
  compactChineseNames(read("public/data/sr-legacy/names-zh.json")),
);
write(
  "public/data/tfda/names-en-search.json",
  compactEnglishNames(read("public/data/tfda/names-en.json")),
);
console.log("Wrote names-zh-search.json and names-en-search.json");
