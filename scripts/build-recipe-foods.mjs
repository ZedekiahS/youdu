// Keep the few full-catalog ingredients used by default recipes available offline.
import { readFileSync, writeFileSync } from "node:fs";
import { expandFood, nameFor } from "../src/catalog-core.js";
import { expandTfdaFood, tfdaEnglishFor } from "../src/tfda-core.js";

const file = (path) => new URL("../" + path, import.meta.url);
const read = (path) => JSON.parse(readFileSync(file("public/data/" + path), "utf8"));
const sr = read("sr-legacy/manifest.json");
const srIndex = read("sr-legacy/index.json");
const zh = read("sr-legacy/names-zh.json");
const tfda = read("tfda/manifest.json");
const tfdaIndex = read("tfda/index.json");
const en = read("tfda/names-en.json");
const records = [
  // Drafts saved before the shrimp recipe changed still reference 174210 by ID.
  ...["170427", "174210"].map((id) => {
    const row = srIndex.find(([fdc]) => fdc === id);
    return expandFood(row, read("sr-legacy/" + id.slice(0, 3) + ".json")[id], sr, nameFor(row, zh));
  }),
  ...["R2000101", "P0700401", "P0700501", "J21009"].map((code) => {
    const entry = tfdaIndex.find((e) => e.sourceCode === code);
    return expandTfdaFood(
      entry,
      read("tfda/" + entry.shard + ".json")[code],
      tfda,
      tfdaEnglishFor(entry, en),
    );
  }),
];
writeFileSync(file("src/recipe-foods.json"), JSON.stringify(records, null, 2) + "\n");
