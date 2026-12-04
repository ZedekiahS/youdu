// The food list only needs display names and review flags. These compact
// files are derived from the full name tables (which stay the source of
// truth and are loaded for food details); tests check they match exactly.
import { tfdaStateSummary } from "./tfda-core.js";

export function compactChineseNames(full) {
  const { version, method, sourceIndexSha256, count } = full;
  const entries = {};
  for (const [id, e] of Object.entries(full.entries))
    entries[id] = [e.name, e.status, e.notes?.[0] || ""];
  return { version, method, sourceIndexSha256, count, entries };
}
export function compactEnglishNames(full) {
  const { version, method, sourceIndexSha256, count } = full;
  const entries = {};
  for (const [id, e] of Object.entries(full.entries))
    entries[id] = [
      e.originalName,
      e.name,
      e.identityWarning || "",
      tfdaStateSummary(e.originalDescription),
    ];
  return { version, method, sourceIndexSha256, count, entries };
}

export function searchNameFor(row, names) {
  const entry = names?.entries?.[row[0]];
  if (!entry || !/[㐀-鿿]/.test(entry[0]))
    throw Error("中文名称与原始食品不匹配，请重新核对资料库");
  return { name: entry[0], status: entry[1], notes: entry[2] ? [entry[2]] : [] };
}
export function tfdaSearchEntry(entry, names) {
  const e = names?.entries?.[entry.sourceCode];
  if (!e || e[0] !== entry.originalName) throw Error("英文补译与食品身份不匹配，请重新核对资料库");
  return {
    ...entry,
    stateSummary: e[3],
    identityWarning: e[2],
    needsReview: !!e[2],
    aliases: [...entry.aliases, e[1]],
  };
}
