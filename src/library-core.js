// Adapter for the libraries that share one compact file layout: an index for
// the list, per-food source values for details, and a manifest naming the
// source. Each food keeps its own library's source; nothing is merged across.
import { nutrientKeys } from "./nutrition-core.js";
export const LIBRARIES = {
  pack: "packaged",
  dish: "dishes",
  fndds: "fndds",
  mext: "mext",
};
const units = { kcal: "千卡", sodium: "毫克" };

export const libraryOf = (id) => LIBRARIES[/^([a-z]+)-/.exec(id)?.[1]];
const revisionFor = (code, manifest) => `${manifest.revisionPrefix}-${code}-r1`;
export function libraryEntry(entry, manifest) {
  return {
    ...entry,
    revision: revisionFor(entry.sourceCode, manifest),
    sourceLabel: manifest.label,
  };
}
export function expandLibraryFood(entry, raw, manifest, directory) {
  if (!raw?.values) throw Error("食品来源摘录不完整");
  const nutrients = {},
    fields = {},
    unit = entry.unit || "g";
  for (const key of nutrientKeys) {
    const [value, status, derivation] = raw.values[key] || [];
    if (value !== null && (!Number.isFinite(value) || value < 0))
      throw Error("营养数值无效，请核对原始来源");
    if ((value === null) !== (status === "missing")) throw Error("食品来源摘录不完整");
    nutrients[key] = value;
    fields[key] = {
      value,
      unit: units[key] || "克",
      status,
      sourceId: manifest.sourceId,
      sourceRowId: entry.sourceCode,
      derivation,
    };
  }
  return {
    id: entry.id,
    library: directory,
    sourceCode: entry.sourceCode,
    name: entry.name,
    originalName: entry.originalName,
    group: entry.category,
    sourceLabel: manifest.label,
    state: raw.description || manifest.region,
    basis: unit === "ml" ? "每 100 毫升" : "每 100 克",
    basisUnit: unit,
    ...(raw.servingGrams ? { servingGrams: raw.servingGrams } : {}),
    ...(raw.ingredients
      ? {
          ingredients: raw.ingredients,
          waterGrams: raw.waterGrams,
          finishedGrams: raw.finishedGrams,
        }
      : {}),
    sourceId: manifest.sourceId,
    source: manifest.organization,
    organization: manifest.organization,
    dataset: manifest.dataset,
    version: manifest.version,
    publicationDate: raw.date || manifest.checked,
    verifiedAt: manifest.checked,
    region: manifest.region,
    verification: manifest.verification,
    license: manifest.license,
    licenseUrl: manifest.licenseUrl,
    ...(manifest.attribution ? { attribution: manifest.attribution } : {}),
    identityNote: manifest.identityNote,
    sourceUrl: raw.url || manifest.sourceUrl,
    evidenceUrl: `/data/${directory}/foods.json`,
    manifestUrl: `/data/${directory}/manifest.json`,
    revision: revisionFor(entry.sourceCode, manifest),
    nutrients,
    fields,
  };
}
