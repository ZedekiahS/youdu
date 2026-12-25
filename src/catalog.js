import { useEffect, useState } from "react";
import portions from "./household-portions.json";
import { foods, foodById } from "./model";
import { expandFood, nameFor, nameStatus } from "./catalog-core.js";
import { expandTfdaFood, tfdaEnglishFor } from "./tfda-core.js";
import { LIBRARIES, expandLibraryFood, libraryEntry, libraryOf } from "./library-core.js";
import { searchNameFor, tfdaSearchEntry } from "./search-names.js";
const curated = new Map(foods.map((f) => [f.fdcId, f]));
// The project's own list starts with the most basic form of each food.
const curatedOrder = new Map(foods.map((f, i) => [f.id, i]));
const orderOf = (f) => curatedOrder.get(f.id) ?? curatedOrder.size;
let cache, pending;
const shards = new Map();
async function json(url) {
  // fetch rejects with the browser's own English message when offline.
  const res = await fetch(url).catch(() => null);
  if (!res?.ok) throw Error("资料库暂时无法读取，请重试");
  return res.json();
}
async function loadLibrary(directory) {
  const [manifest, index] = await Promise.all([
    json(`/data/${directory}/manifest.json`),
    json(`/data/${directory}/index.json`),
  ]);
  if (index.length !== manifest.count) throw Error("食品索引与来源版本不匹配");
  return { directory, manifest, entries: index.map((e) => libraryEntry(e, manifest)) };
}
// The list and search use compact name files; full name tables (with every
// translation note) load only when a food's details are opened.
export function loadCatalog() {
  if (cache) return Promise.resolve(cache);
  return (pending ||= Promise.all([
    json("/data/sr-legacy/manifest.json"),
    json("/data/sr-legacy/index.json"),
    json("/data/sr-legacy/names-zh-search.json"),
    json("/data/tfda/manifest.json"),
    json("/data/tfda/index.json"),
    json("/data/tfda/names-en-search.json"),
    // An offline device may have the newest app but still the previous foods.
    // A library it cannot read is left out for now instead of hiding the rest.
    Promise.all(Object.values(LIBRARIES).map((d) => loadLibrary(d).catch(() => null))),
  ])
    .then(([manifest, rows, names, tfdaManifest, tfdaEntries, tfdaEnglish, loaded]) => {
      const libraries = loaded.filter(Boolean),
        incomplete = libraries.length < loaded.length;
      if (names.sourceIndexSha256 !== manifest.indexSha256 || names.count !== rows.length)
        throw Error("中文名称版本与食品库不匹配，请重新核对资料");
      if (tfdaEntries.length !== tfdaManifest.count) throw Error("食药署索引与来源版本不匹配");
      if (
        tfdaEnglish.sourceIndexSha256 !== tfdaManifest.indexSha256 ||
        tfdaEnglish.count !== tfdaEntries.length
      )
        throw Error("英文补译版本与食品库不匹配");
      const englishEntries = tfdaEntries.map((e) => ({
        ...tfdaSearchEntry(e, tfdaEnglish),
        sourceLabel: "台湾食药署",
      }));
      const catalog = {
        incomplete,
        manifest,
        rows,
        names,
        tfdaManifest,
        tfdaEntries,
        tfdaEnglish,
        libraries: Object.fromEntries(libraries.map((l) => [l.directory, l])),
        entries: rows
          .map((row) => usdaCatalogEntry(row, manifest, searchNameFor(row, names)))
          .concat(englishEntries, ...libraries.map((l) => l.entries))
          .map((f) => (f.id in portions.foods ? { ...f, common: true } : f))
          .sort((a, b) => orderOf(a) - orderOf(b)),
      };
      // Read the missing part again next time instead of keeping the gap.
      if (incomplete) pending = null;
      else cache = catalog;
      return catalog;
    })
    .catch((e) => {
      pending = null;
      throw e;
    }));
}
export function usdaCatalogEntry(row, manifest, translation) {
  const f = curated.get(row[0]);
  return {
    id: f?.id || "usda-" + row[0],
    revision: f?.revision || `sr2018-${row[0]}-r1`,
    fdcId: row[0],
    name: f?.name || translation.name,
    originalName: row[1],
    category: manifest.groups[row[2]]?.name || "其他",
    state: f?.state || nameStatus(translation),
    kcal: row[3],
    aliases: f?.aliases || [],
    curated: !!f,
    sourceLabel: "美国农业部",
    needsReview: translation.status === "needs-review",
    identityNote: translation.notes?.[0] || "",
  };
}
const fullNames = new Map();
function loadNames(url, compact) {
  if (!fullNames.has(url))
    fullNames.set(
      url,
      json(url)
        .then((full) => {
          if (
            full.version !== compact.version ||
            full.sourceIndexSha256 !== compact.sourceIndexSha256 ||
            full.count !== compact.count
          )
            throw Error("名称表版本与食品库不匹配，请重新核对资料");
          return full;
        })
        .catch((e) => {
          fullNames.delete(url);
          throw e;
        }),
    );
  return fullNames.get(url);
}
export async function loadFood(id) {
  if (foodById[id]) return foodById[id];
  const {
    rows,
    manifest,
    names: compactNames,
    tfdaEnglish,
    tfdaEntries,
    tfdaManifest,
    libraries,
  } = await loadCatalog();
  const directory = libraryOf(id);
  if (directory) {
    if (!libraries[directory]) throw Error("资料库暂时无法读取，请重试");
    const { manifest, entries } = libraries[directory],
      entry = entries.find((e) => e.id === id);
    if (!entry) throw Error("没有找到这条食品");
    const key = directory + "/foods";
    if (!shards.has(key))
      shards.set(
        key,
        json(`/data/${key}.json`).catch((e) => {
          shards.delete(key);
          throw e;
        }),
      );
    const raw = (await shards.get(key))[entry.sourceCode];
    return (foodById[id] = expandLibraryFood(entry, raw, manifest, directory));
  }
  if (id.startsWith("tfda-")) {
    const entry = tfdaEntries.find((e) => e.id === id);
    if (!entry) throw Error("没有找到这条食品");
    const key = "tfda-" + entry.shard;
    if (!shards.has(key))
      shards.set(
        key,
        json("/data/tfda/" + entry.shard + ".json").catch((e) => {
          shards.delete(key);
          throw e;
        }),
      );
    return (foodById[id] = expandTfdaFood(
      entry,
      (await shards.get(key))[entry.sourceCode],
      tfdaManifest,
      tfdaEnglishFor(entry, await loadNames("/data/tfda/names-en.json", tfdaEnglish)),
    ));
  }
  const row = rows.find((r) => "usda-" + r[0] === id);
  if (!row) throw Error("没有找到这条食品");
  const shard = String(Math.floor(Number(row[0]) / 1000));
  if (!shards.has(shard))
    shards.set(
      shard,
      json("/data/sr-legacy/" + shard + ".json").catch((e) => {
        shards.delete(shard);
        throw e;
      }),
    );
  const raw = (await shards.get(shard))[row[0]];
  if (!Array.isArray(raw)) throw Error("食品来源摘录不完整");
  const names = await loadNames("/data/sr-legacy/names-zh.json", compactNames);
  return (foodById[id] = expandFood(row, raw, manifest, nameFor(row, names)));
}
export function useCatalog() {
  const [data, setData] = useState(cache),
    [error, setError] = useState(""),
    [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    loadCatalog()
      .then((d) => {
        if (active) {
          setData(d);
          setError("");
        }
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [attempt]);
  return {
    data,
    error,
    retry: () => {
      setError("");
      setAttempt((n) => n + 1);
    },
  };
}
