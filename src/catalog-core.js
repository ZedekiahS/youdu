// Raw source identities stay separate from Chinese search hints.
export function nameFor(row, names) {
  const entry = names?.entries?.[row[0]];
  if (!entry || entry.originalName !== row[1] || !/[\u3400-\u9fff]/.test(entry.name))
    throw Error("中文名称与原始食品不匹配，请重新核对资料库");
  return { ...entry, version: names.version, method: names.method };
}
export const nameStatus = (entry) =>
  entry?.status === "curated"
    ? "原有中文映射"
    : entry?.status === "needs-review"
      ? "中文译名 · 有待核对项"
      : "中文直译 · 未逐条审核";
export function expandFood(row, raw, manifest, translation) {
  const [fdcId, originalName, categoryId, , publicationDate] = row;
  const fields = {},
    nutrients = {};
  for (const [nid, key] of Object.entries(manifest.keys)) {
    const r = raw.find((r) => r.nutrient_id === nid),
      d = manifest.derivations[r?.derivation_id],
      value = r?.amount == null || String(r.amount).trim() === "" ? null : Number(r.amount);
    nutrients[key] = value;
    fields[key] = {
      value,
      unit: manifest.definitions[nid].unit_name,
      status:
        value == null
          ? "missing"
          : ["2", "5"].includes(d?.source_id) ||
              /calculat|estimat|imput|assum/i.test(d?.description || "")
            ? "estimated"
            : value === 0
              ? "reported-zero"
              : "reported",
      sourceId: manifest.sourceId,
      sourceRowId: r?.id || null,
      nutrientId: nid,
      derivation: d?.description || "未提供",
      derivationCode: d?.code || null,
      dataPoints: r?.data_points ?? null,
    };
  }
  return {
    id: "usda-" + fdcId,
    fdcId,
    name: translation?.name || originalName,
    originalName,
    ...(translation ? { translation } : {}),
    group: manifest.groups[categoryId]?.name || "其他",
    state: translation
      ? "品种、部位与加工状态见中英文名称；实际食品对应关系需核对"
      : "原始英文名称包含品种、部位与加工状态；中文名尚未核对",
    basis: "每 100 克可食部分",
    basisUnit: "g",
    sourceId: manifest.sourceId,
    source: "USDA FoodData Central · SR Legacy",
    version: "2018-04",
    revision: `sr2018-${fdcId}-r1`,
    publicationDate,
    region: "美国历史资料；不代表中国同名食品或当前品牌配方",
    license: manifest.license,
    verifiedAt: manifest.checked,
    verification: "数值直接来自固定原始 CSV；中文为本项目译名，不改变来源或食品身份",
    sourceUrl: `https://fdc.nal.usda.gov/food-details/${fdcId}/nutrients`,
    evidenceUrl: `/data/sr-legacy/${Math.floor(Number(fdcId) / 1000)}.json`,
    nutrients,
    fields,
  };
}
const hints = {
  鸡: "chicken",
  鸡肉: "chicken",
  鸡蛋: "egg",
  鸭: "duck",
  猪: "pork",
  牛肉: "beef",
  羊: "lamb",
  鱼: "fish",
  虾: "shrimp",
  米饭: "rice",
  大米: "rice",
  燕麦: "oats",
  面条: "noodles",
  面包: "bread",
  豆腐: "tofu",
  豆奶: "soymilk",
  牛奶: "milk",
  酸奶: "yogurt",
  苹果: "apple",
  香蕉: "banana",
  橙: "orange",
  番茄: "tomato",
  西红柿: "tomato",
  土豆: "potato",
  红薯: "sweet potato",
  菠菜: "spinach",
  西兰花: "broccoli",
  蘑菇: "mushroom",
  花生: "peanut",
  核桃: "walnut",
  杏仁: "almond",
  芝麻: "sesame",
  酱油: "soy sauce",
  生: "raw",
  熟: "cooked",
};
// Mainland words for foods the libraries list under another name. Each entry
// only widens the search; the source names stay on screen.
const synonyms = {
  方便面: ["泡麵", "速食麵", "即食面", "instant noodle", "ramen noodle"],
  泡面: ["泡麵", "速食麵", "方便面", "ramen noodle"],
  水饺: ["水餃", "饺子"],
  饺子: ["水餃", "水饺", "dumpling"],
  馄饨: ["餛飩", "云吞", "抄手"],
  云吞: ["餛飩", "馄饨", "雲吞"],
  寿司: ["壽司", "sushi"],
  粽子: ["粽"],
  烧麦: ["燒賣", "烧卖"],
  烧卖: ["燒賣", "烧麦"],
  咸鸭蛋: ["鴨鹹蛋", "鹹鴨蛋"],
  吐司: ["土司", "面包，白色", "面包，全麦"],
  白面包: ["面包，白色"],
  白糖: ["糖，颗粒状"],
  稀饭: ["粥"],
  粉丝: ["冬粉"],
  魔芋: ["蒟蒻", "konjac"],
  生抽: ["淡色醬油", "酱油"],
  腊肠: ["香腸"],
  火腿肠: ["香腸"],
  圆白菜: ["甘藍", "甘蓝", "包菜", "卷心菜"],
  卷心菜: ["甘藍", "甘蓝", "包菜", "圆白菜"],
  包菜: ["甘藍", "甘蓝", "卷心菜", "圆白菜"],
  西红柿: ["番茄"],
  番茄: ["西红柿"],
  土豆: ["馬鈴薯", "马铃薯", "potato"],
  红薯: ["甘薯", "地瓜", "sweet potato"],
  菠萝: ["鳳梨", "凤梨"],
  酸奶: ["優格", "優酪乳", "yogurt"],
  奶酪: ["乾酪", "起司", "芝士", "cheese"],
  芝士: ["乾酪", "起司", "奶酪", "cheese"],
  三文鱼: ["鮭魚", "鲑"],
  金枪鱼: ["鮪魚", "tuna"],
  披萨: ["比薩", "pizza"],
  薯条: ["馬鈴薯條", "french fr"],
  汉堡: ["漢堡", "hamburger"],
  意面: ["意大利面", "義大利麵", "spaghetti"],
  冰淇淋: ["冰激凌", "ice cream"],
};
// Everyday words for the same dish or ingredient, so 西红柿炒鸡蛋 finds 番茄炒蛋.
const everyday = [
  [/西红柿|蕃茄/g, "番茄"],
  [/马铃薯|洋芋/g, "土豆"],
  [/炒鸡蛋/g, "炒蛋"],
  [/鸡蛋炒/g, "蛋炒"],
  [/地瓜|番薯|甘薯/g, "红薯"],
  [/圆白菜|卷心菜/g, "包菜"],
];
const plainWords = (text) =>
  everyday.reduce((t, [from, to]) => t.replace(from, to), text.trim().toLowerCase());
const wordsFor = (q) => [...new Set([q, plainWords(q), ...(synonyms[q] || [])])];
// `text` is whatever a recipe should be found by: its name, or name and ingredients.
export function matchesWords(text, query) {
  const own = plainWords(text);
  return wordsFor(query.trim().toLowerCase()).some((w) => own.includes(plainWords(w)));
}
// The name without a trailing note such as （生） or （未注明品牌）.
const plainName = (name) => name.replace(/（.*$/, "").trim();
const uncooked = /[（，](生|干)|干燥|浓缩物|粉末|干混合|未制备|皮$/;
const uncookedMatters = /谷物|肉|禽|水产|鱼|豆|烘焙|餐|面食|饮料/;
export function searchCatalog(entries, query, category = "全部", energy = "all", source = "全部") {
  const q = query.trim().toLowerCase(),
    translated = hints[q],
    wider = wordsFor(q).slice(1);
  // Search hints for comparable seasoning samples; keep the source names on screen.
  const seasoningTerms = { P0700401: "生抽", P0700501: "减盐生抽 低钠生抽 减盐酱油" };
  const textOf = (f) =>
    `${f.name} ${f.originalName} ${f.fdcId || f.sourceCode || ""} ${(f.aliases || []).join(" ")} ${seasoningTerms[f.sourceCode] || ""}`.toLowerCase();
  const found = entries.filter(
    (f) =>
      (source === "全部" || f.sourceLabel === source) &&
      (category === "全部" || f.category === category) &&
      (energy === "all" ||
        (Number.isFinite(f.kcal) &&
          (energy === "0-100"
            ? f.kcal >= 0 && f.kcal <= 100
            : energy === "100-300"
              ? f.kcal > 100 && f.kcal <= 300
              : energy === "300+"
                ? f.kcal > 300
                : false))) &&
      (!q ||
        textOf(f).includes(q) ||
        (translated && f.originalName.toLowerCase().includes(translated)) ||
        wider.some((w) => textOf(f).includes(w))),
  );
  if (!q) return found;
  // The exact name first, then everyday foods, then ready-to-eat before raw, and
  // names still waiting for review last; the library order decides the rest.
  const rank = (f) => {
    const names = [f.name, ...(f.aliases || [])].map((n) => (n || "").toLowerCase()),
      found = (w) =>
        names.includes(w) || plainName(names[0]) === w
          ? 0
          : names[0].startsWith(w)
            ? 1
            : names.some((n) => n.includes(w))
              ? 2
              : 3,
      code = [f.fdcId, f.sourceCode].some((c) => c && String(c).toLowerCase() === q),
      match = code ? 0 : Math.min(found(q), ...wider.map(found)),
      raw = uncookedMatters.test(f.category) && uncooked.test(f.name);
    return (
      (match === 3) * 1000 +
      (f.needsReview || false) * 100 +
      !(f.common && match < 3) * 50 +
      raw * 10 +
      match
    );
  };
  const ranks = new Map(found.map((f) => [f, rank(f)]));
  return found.sort((a, b) => ranks.get(a) - ranks.get(b));
}

// This is literal catalog lookup, not semantic matching or a nutrition recommendation.
export function assistantFoodQuery(text) {
  return text
    .trim()
    .replace(/^(?:请)?(?:帮我)?(?:查询|查找|搜索|查一下|查|找一下|找)[：:\s]*/, "")
    .replace(/[？?]$/, "")
    .replace(/(?:的)?(?:营养成分|营养|热量)(?:是多少|多少)?$/, "")
    .trim();
}
export function assistantFoodMatches(entries, text) {
  const query = assistantFoodQuery(text);
  return query ? searchCatalog(entries, query).slice(0, 8) : [];
}
