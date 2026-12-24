// Add up the ingredient formulas in scripts/dishes.txt into per-100-gram records:
//   node scripts/build-dishes.mjs
// Every ingredient must exist in the sourced libraries. A dish whose ingredient
// lacks fiber stays without a fiber value; any other gap stops the build.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { expandFood, nameFor } from "../src/catalog-core.js";
import { expandTfdaFood } from "../src/tfda-core.js";
import { calculate, nutrientKeys, nutrientLabels } from "../src/nutrition-core.js";

const file = (path) => new URL("../" + path, import.meta.url);
const text = (path) => readFileSync(file(path), "utf8");
const data = (path) => JSON.parse(text("public/data/" + path));
const sr = data("sr-legacy/manifest.json"),
  zh = data("sr-legacy/names-zh.json"),
  tfda = data("tfda/manifest.json");
const srRows = new Map(data("sr-legacy/index.json").map((r) => [r[0], r]));
const tfdaRows = new Map(data("tfda/index.json").map((e) => [e.sourceCode, e]));
const curated = new Map(JSON.parse(text("src/foods.json")).map((f) => [f.id, f]));
const shards = new Map();
const shard = (path) => {
  if (!shards.has(path)) shards.set(path, data(path));
  return shards.get(path);
};
function ingredient(id) {
  if (curated.has(id)) return curated.get(id);
  const code = id.replace(/^(usda|tfda)-/, "");
  if (id.startsWith("tfda-")) {
    const entry = tfdaRows.get(code);
    if (entry) return expandTfdaFood(entry, shard(`tfda/${entry.shard}.json`)[code], tfda);
  }
  const row = srRows.get(code);
  if (!row) throw Error("没有这项食材：" + id);
  return expandFood(row, shard(`sr-legacy/${code.slice(0, 3)}.json`)[code], sr, nameFor(row, zh));
}
const round = (v, n = 2) => Number(v.toFixed(n));

const source = text("scripts/dishes.txt");
const ids = new Map(),
  index = [],
  foods = {},
  names = new Set();
for (const line of source.split("\n")) {
  if (!line || line.startsWith("#")) continue;
  if (line.startsWith("@")) {
    const [name, id] = line.slice(1).split("=");
    ids.set(name.trim(), id.trim());
    continue;
  }
  const cells = line.split("|").map((s) => s.trim());
  if (cells.length !== 7) throw Error("格式不对：" + line);
  const [code, name, aliases, category, serving, water, list] = cells;
  if (foods[code] || names.has(name)) throw Error("编号或名称重复：" + line);
  names.add(name);
  const items = list.split(",").map((part) => {
    const [, short, standIn, grams] = part.trim().match(/^(.+?)(?:\[代(.+?)\])? ([\d.]+)$/);
    const id = ids.get(short);
    if (!id) throw Error(`${name}：未定义食材 ${short}`);
    const food = ingredient(id);
    const gap = nutrientKeys.find((k) => k !== "fiber" && food.nutrients[k] == null);
    if (gap) throw Error(`${name}：${food.name} 缺少${nutrientLabels[gap]}`);
    return { foodId: id, short, standIn, grams: Number(grams), snapshot: food };
  });
  const total = calculate(items),
    finished = items.reduce((sum, i) => sum + i.grams, Number(water));
  const solids = items.reduce((sum, i) => {
    const n = i.snapshot.nutrients;
    return sum + ((n.protein + n.fat + n.carbs) * i.grams) / 100;
  }, 0);
  const lacking = (k) =>
    items
      .filter((i) => i.snapshot.nutrients[k] == null)
      .map((i) => i.snapshot.name)
      .join("、");
  // The finished dish cannot weigh less than its dry matter.
  if (!(finished > solids)) throw Error(`${name}：成品重量不合理`);
  const values = Object.fromEntries(
    nutrientKeys.map((k) => [
      k,
      total[k] == null
        ? [null, "missing", `来源没有${lacking(k)}的数值，不按零计算`]
        : [round((total[k] * 100) / finished), "estimated", "按食材用量加总后除以估计成品重量"],
    ]),
  );
  index.push({
    id: "dish-" + code,
    sourceCode: code,
    name,
    originalName: name,
    category,
    kcal: round(values.kcal[0], 0),
    aliases: aliases.split(/\s+/),
  });
  foods[code] = {
    values,
    servingGrams: Number(serving),
    finishedGrams: round(finished),
    waterGrams: Number(water),
    ingredients: items.map((i) => ({
      foodId: i.foodId,
      name: i.standIn ? `${i.standIn}（用${i.snapshot.name}代替）` : i.snapshot.name,
      grams: i.grams,
      revision: i.snapshot.revision,
    })),
  };
}
const sha = (s) => createHash("sha256").update(s).digest("hex");
const write = (path, value) => {
  const s = JSON.stringify(value) + "\n";
  writeFileSync(file("public/data/dishes/" + path), s);
  return sha(s);
};
mkdirSync(file("public/data/dishes"), { recursive: true });
const indexSha256 = write("index.json", index),
  foodsSha256 = write("foods.json", foods);
write("manifest.json", {
  sourceId: "youdu-dishes-1",
  revisionPrefix: "dish1",
  label: "有度估算",
  dataset: "大陆家常菜与小吃的食材配方",
  organization: "有度自编配方；食材数值来自美国农业部与台湾食药署",
  version: "第 1 版 · 2026-12-24",
  checked: "2026-12-24",
  sourceUrl: "https://github.com/ZedekiahS/youdu/blob/main/scripts/dishes.txt",
  license: "配方为本项目自编；食材数值沿用原库许可（CC0、政府資料開放授權條款－第1版）",
  licenseUrl: "https://data.gov.tw/license",
  region: "大陆常见做法的估算；各地各店的用油、用盐和份量差别很大",
  verification:
    "这是估算，不是实测，也没有官方机构核对过这道菜。食材用量、含水量和成品重量由本项目设定，营养由下面列出的每项食材加总得出。实际数值会随用油、盐和份量明显变化。",
  identityNote: "想更准，可以在菜谱里按自己的用量称重计算；店里有营养标示时以标示为准。",
  count: index.length,
  missingFields: Object.values(foods).filter((f) => f.values.fiber[0] == null).length,
  formulasSha256: sha(source),
  indexSha256,
  foodsSha256,
});
console.log(JSON.stringify({ dishes: index.length }));
