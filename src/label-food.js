// Foods the person enters from a package nutrition label. The record keeps what
// the label says; values per 100 g or 100 ml are derived from it, so meals, recipes,
// backups and sync use the same calculation and frozen snapshots as other foods.
import { nutrientKeys } from "./nutrition-core.js";
export const LABEL_SOURCE = "user-label";
export const MY_FOODS = "我的食品";
export const KJ_PER_KCAL = 4.184;
export const isLabelFoodId = (id) => typeof id === "string" && id.startsWith("custom-");
// Both the half-bottle and full-bottle shortcuts must fit the food amount field.
export const validBottleMl = (v) => Number.isFinite(v) && v >= 0.2 && v <= 10000;

const text = (v) => v == null || typeof v === "string";
const unitOf = (key, label) =>
  key === "kcal" ? (label.energyUnit === "kJ" ? "千焦" : "千卡") : key === "sodium" ? "毫克" : "克";
// Above these amounts per 100 grams the label was misread or a unit is wrong.
const limits = { kcal: 950, protein: 100, fat: 100, carbs: 100, fiber: 100, sodium: 40000 };

// Throws a message for the form when the label cannot be a real food.
export function labelFood(record) {
  const { id, title, brand, basis, servingGrams, bottleMl, label, date, revision } = record || {};
  const volume = basis === "100ml";
  if (!isLabelFoodId(id) || typeof revision !== "string" || !revision)
    throw Error("自建食品编号无效");
  if (typeof title !== "string" || !title.trim() || !text(brand)) throw Error("请填写食品名称");
  if (
    !["100g", "100ml", "serving"].includes(basis) ||
    !label ||
    !["kJ", "kcal"].includes(label.energyUnit)
  )
    throw Error("标签基准或能量单位无效");
  if (basis === "serving" && !(Number.isFinite(servingGrams) && servingGrams > 0))
    throw Error("请填写每份的克数");
  if (bottleMl != null && (!volume || !validBottleMl(bottleMl)))
    throw Error("每 100 毫升标签的整瓶容量应为 0.2 至 10000 毫升");
  if (label.kcal == null) throw Error("请填写标签上的能量");
  const nutrients = {},
    fields = {},
    basisText = volume
      ? "每 100 毫升"
      : basis === "serving"
        ? `每份 ${servingGrams} 克`
        : "每 100 克";
  for (const key of nutrientKeys) {
    const printed = label[key] ?? null;
    if (printed !== null && (!Number.isFinite(printed) || printed < 0))
      throw Error("营养数值无效，请核对标签");
    let value = printed;
    if (value !== null && key === "kcal" && label.energyUnit === "kJ") value /= KJ_PER_KCAL;
    if (value !== null && basis === "serving") value = (value * 100) / servingGrams;
    if (!volume && value > limits[key])
      throw Error("折合每 100 克的数值过高，请核对单位和每份克数");
    if (volume && !Number.isFinite(value * 10000)) throw Error("每 100 毫升的数值过高，请核对标签");
    nutrients[key] = value;
    fields[key] = {
      value,
      unit: key === "kcal" ? "KCAL" : key === "sodium" ? "MG" : "G",
      status: value === null ? "missing" : value === 0 ? "reported-zero" : "reported",
      sourceId: LABEL_SOURCE,
      derivation:
        printed === null ? "标签未标示" : `标签${basisText}：${printed} ${unitOf(key, label)}`,
    };
  }
  // A mass limit can't be inferred from 100 ml without the product's density.
  if (!volume && nutrients.protein + nutrients.fat + nutrients.carbs > 105)
    throw Error("每 100 克里的蛋白质、脂肪和碳水化合物超过了 100 克，请核对基准");
  return {
    id,
    name: title,
    originalName: title,
    brand: brand || "",
    group: MY_FOODS,
    state: [brand, "本人按标签录入"].filter(Boolean).join(" · "),
    basis: basis === "serving" ? `每 100 克（由标签${basisText}换算）` : basisText,
    basisUnit: volume ? "ml" : "g",
    ...(bottleMl != null ? { bottleMl } : {}),
    ...(basis === "serving" ? { servingGrams } : {}),
    sourceId: LABEL_SOURCE,
    source: "本人按包装营养标签录入",
    version: date,
    verifiedAt: date,
    revision,
    nutrients,
    fields,
  };
}
// Energy far from what the listed nutrients add up to usually means kJ and kcal
// were mixed up. Alcohol and sugar alcohols also differ, so this only warns.
export function energyMismatch({ nutrients: n }) {
  if ([n.kcal, n.protein, n.fat, n.carbs].some((v) => v == null)) return null;
  const expected = n.protein * 4 + n.fat * 9 + n.carbs * 4 + (n.fiber || 0) * 2;
  const off = Math.abs(n.kcal - expected);
  return off > 25 && off > 0.3 * Math.max(n.kcal, expected) ? expected : null;
}
export function findLabelFood(state, id) {
  const record = isLabelFoodId(id) && state.customFoods?.find((f) => f.id === id);
  return record ? labelFood(record) : undefined;
}
export const labelFoodEntries = (records = []) =>
  records
    .slice()
    .reverse()
    .map((record) => {
      const f = labelFood(record);
      return {
        id: f.id,
        name: f.name,
        originalName: f.name,
        category: MY_FOODS,
        stateSummary: f.brand,
        sourceLabel: "本人按标签录入",
        unit: f.basisUnit,
        kcal: f.nutrients.kcal,
        aliases: [f.brand],
      };
    });
