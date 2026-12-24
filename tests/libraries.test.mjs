import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { LIBRARIES, expandLibraryFood, libraryEntry, libraryOf } from "../src/library-core.js";
import { searchCatalog } from "../src/catalog-core.js";
import { amountUnit, calculate } from "../src/nutrition-core.js";

const text = (path) => readFileSync(new URL("../public/data/" + path, import.meta.url), "utf8");
const sha = (s) => createHash("sha256").update(s).digest("hex");
const libraries = Object.values(LIBRARIES).map((directory) => {
  const manifest = JSON.parse(text(directory + "/manifest.json"));
  return {
    directory,
    manifest,
    foods: JSON.parse(text(directory + "/foods.json")),
    entries: JSON.parse(text(directory + "/index.json")).map((e) => libraryEntry(e, manifest)),
  };
});
const all = libraries.flatMap((l) => l.entries);
const open = (id) => {
  const l = libraries.find((x) => x.directory === libraryOf(id)),
    entry = l.entries.find((e) => e.id === id);
  return expandLibraryFood(entry, l.foods[entry.sourceCode], l.manifest, l.directory);
};

test("every added food opens with a named source, licence, link and consistent numbers", () => {
  assert.equal(new Set(all.map((e) => e.id)).size, all.length);
  for (const { manifest, directory, entries, foods } of libraries) {
    assert.equal(sha(text(directory + "/index.json")), manifest.indexSha256);
    assert.equal(sha(text(directory + "/foods.json")), manifest.foodsSha256);
    assert.equal(entries.length, manifest.count);
    assert.equal(Object.keys(foods).length, manifest.count);
    for (const entry of entries) {
      const f = open(entry.id);
      for (const key of ["source", "dataset", "version", "license", "verification", "region"])
        assert.ok(f[key], entry.id + " " + key);
      assert.match(f.sourceUrl, /^https:\/\//);
      assert.ok(entry.sourceLabel && f.revision === entry.revision && f.originalName);
      assert.ok(Math.abs(entry.kcal - f.nutrients.kcal) <= 0.5, entry.id);
      const { protein, fat, carbs } = f.nutrients;
      if (![protein, fat, carbs].includes(null))
        assert.ok(protein + fat + carbs <= 101.5, entry.id);
      calculate([{ foodId: f.id, grams: 50, snapshot: f }]);
    }
  }
});

test("the foods that used to be missing are found, and each result names its source", () => {
  for (const q of "螺蛳粉 热干面 肉夹馍 凉皮 辣条 老干妈 麻辣烫 红烧肉 回锅肉 鱼香肉丝 方便面 饺子 粽子 月饼 巨无霸 披萨 寿司 拉面 石锅拌饭 咖喱鸡 提拉米苏 拿铁 珍珠奶茶 可颂".split(
    " ",
  )) {
    const found = searchCatalog(all, q);
    assert.ok(found.length, q);
    assert.ok(found.every((e) => e.sourceLabel));
  }
  const labelled = searchCatalog(all, "螺蛳粉", "全部", "all", "包装标签");
  assert.ok(labelled.length && labelled.every((e) => e.id.startsWith("pack-")));
});

test("estimated dishes list their ingredients and are never presented as measured", () => {
  const { foods, entries } = libraries.find((l) => l.directory === "dishes");
  for (const e of entries) {
    const f = open(e.id);
    assert.ok(Object.values(f.fields).every((x) => ["estimated", "missing"].includes(x.status)));
    assert.match(f.verification, /不是实测/);
    const sum = f.ingredients.reduce((n, i) => n + i.grams, f.waterGrams);
    assert.ok(Math.abs(sum - foods[e.sourceCode].finishedGrams) < 0.01, e.name);
    assert.ok(f.ingredients.every((i) => i.foodId && i.revision && i.name));
  }
});

test("labels per 100 ml stay in millilitres and keep unlisted nutrients missing", () => {
  const drink = open(all.find((e) => e.unit === "ml").id);
  assert.equal(amountUnit(drink), "毫升");
  assert.match(drink.basis, /毫升/);
  assert.equal(calculate([{ snapshot: drink, grams: 250 }]).kcal, drink.nutrients.kcal * 2.5);
  const gap = all
    .map((e) => e.id)
    .filter((id) => id.startsWith("pack-"))
    .map(open);
  assert.ok(gap.some((f) => f.nutrients.fiber === null && f.fields.fiber.status === "missing"));
});

test("foreign dishes copy the official record and say when a value is estimated", () => {
  const bigMac = open("fndds-27510389");
  assert.equal(bigMac.originalName, "Big Mac (McDonalds)");
  assert.deepEqual([bigMac.nutrients.kcal, bigMac.nutrients.sodium], [261, 485]);
  const gyoza = open("mext-18002");
  assert.match(gyoza.originalName, /ぎょうざ$/);
  assert.equal(gyoza.nutrients.kcal, 209);
  assert.equal(gyoza.fields.protein.status, "estimated"); // printed as (6.9)
  assert.equal(open("mext-18021").nutrients.fiber, null); // printed as "-"
});
