import { calculate } from "./nutrition-core.js";
import { PORTION_TOLERANCE, portionTotal } from "./batch-portions.js";
import { LABEL_SOURCE, labelFood, validBottleMl } from "./label-food.js";
import foods from "./foods.json" with { type: "json" };
import recipeFoods from "./recipe-foods.json" with { type: "json" };
import legacyRecipes from "./legacy-meal-recipes.json" with { type: "json" };
import motionExercises from "./motion-exercises.json" with { type: "json" };
const defaultFoodIds = new Set([...foods, ...recipeFoods].map((f) => f.id));
const exerciseIds = new Set(["chair", "wall", "squat", ...motionExercises.map((e) => e.id)]);
const recordLists = [
  "batchAdjustments",
  "meals",
  "workouts",
  "weights",
  "measurements",
  "pendingMeals",
  "indicators",
  "customFoods",
  "plans",
];
const fail = (message) => {
  throw Error(message);
};
const list = (value) => Array.isArray(value) && value.length <= 50000;
const positive = (value) => Number.isFinite(value) && value > 0;
export function validDate(value) {
  return (
    typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value
  );
}
// PRs 13–16 flattened each recipe into an ordered run of ingredients, rounded
// to 0.1 g. The original serving weight was not saved. Use the ratios from
// 4f941d8, independent of future recipes, without rewriting historical intake.
function roundedIngredient(rows, index) {
  return legacyRecipes.some((recipe) => {
    const offset = recipe.findIndex(([id]) => id === rows[index].foodId);
    if (offset < 0 || offset > index) return false;
    const start = index - offset;
    const total = recipe.reduce((sum, [, weight]) => sum + weight, 0);
    let low = 0.1 / total,
      high = 10000 / total;
    // Every ingredient's rounding interval must admit the same portion ratio.
    for (const [j, [id, weight]] of recipe.entries()) {
      const row = rows[start + j];
      if (
        row?.foodId !== id ||
        row.snapshot?.id !== id ||
        row.snapshot.basisUnit !== "g" ||
        !Number.isInteger(row.grams * 10)
      )
        return false;
      low = Math.max(low, (row.grams - 0.05) / weight);
      high = Math.min(high, (row.grams + 0.05) / weight);
    }
    return low <= high + Number.EPSILON;
  });
}
function items(rows, allowLegacyPortions = false) {
  if (!list(rows) || !rows.length) fail("食品记录为空或无效");
  for (const [index, i] of rows.entries()) {
    if (
      !i ||
      typeof i.foodId !== "string" ||
      !(
        positive(i.grams) ||
        (allowLegacyPortions && i.grams === 0 && roundedIngredient(rows, index))
      ) ||
      !i.snapshot?.nutrients ||
      (i.snapshot.id && i.snapshot.id !== i.foodId)
    )
      fail("食品快照与条目不符");
    calculate([i]);
    if (i.snapshot.sourceId === LABEL_SOURCE && !["g", "ml"].includes(i.snapshot.basisUnit))
      fail("自建食品快照缺少计量单位");
    if (
      i.snapshot.bottleMl != null &&
      (i.snapshot.basisUnit !== "ml" || !validBottleMl(i.snapshot.bottleMl))
    )
      fail("食品快照的整瓶容量无效");
    if (i.revision && i.snapshot.revision && i.revision !== i.snapshot.revision)
      fail("食品版本不一致");
    for (const [key, field] of Object.entries(i.snapshot.fields || {})) {
      if (!field || field.value !== i.snapshot.nutrients[key]) fail("营养数值与来源字段不一致");
    }
  }
}
function moves(rows) {
  if (!Array.isArray(rows) || !rows.length || rows.length > 50) fail("训练动作无效");
  const seen = new Set();
  for (const m of rows) {
    if (
      !m ||
      !exerciseIds.has(m.exerciseId) ||
      seen.has(m.exerciseId) ||
      !Number.isInteger(m.sets) ||
      m.sets < 1 ||
      m.sets > 20 ||
      !Number.isInteger(m.reps) ||
      m.reps < 1 ||
      m.reps > 100
    )
      fail("训练动作、组数或次数无效");
    seen.add(m.exerciseId);
  }
  return new Set(
    rows.flatMap((m) => Array.from({ length: m.sets }, (_, i) => m.exerciseId + "-" + i)),
  );
}
function plan(p) {
  if (
    !validDate(p.date) ||
    typeof p.time !== "string" ||
    !/^([01]\d|2[0-3]):[0-5]\d$/.test(p.time) ||
    !["meal", "workout", "habit"].includes(p.type)
  )
    fail("计划日期、时间或类型无效");
  if (p.training) moves(p.training.moves);
}
function record(kind, r, state, history = false) {
  if (!r || typeof r.id !== "string" || (r.date != null && !validDate(r.date)))
    fail("记录编号或日期无效");
  if (kind === "indicators") {
    const awaitingReport =
      r.reportId === null &&
      typeof r.unlinkedReportId === "string" &&
      r.unlinkedReportId.trim() &&
      r.confirmed === false;
    const linked = r.unlinkedReportId == null && state.reports.some((x) => x.id === r.reportId);
    if (
      !validDate(r.date) ||
      !Number.isFinite(r.value) ||
      !["=", "<", ">", "≤", "≥"].includes(r.comparator) ||
      typeof r.name !== "string" ||
      typeof r.unit !== "string" ||
      (!awaitingReport && !linked)
    )
      fail("指标或关联报告无效");
  }
  if (
    kind === "pendingMeals" &&
    (!validDate(r.date) ||
      !["早餐", "午餐", "晚餐", "加餐"].includes(r.meal) ||
      typeof r.title !== "string" ||
      !r.title.trim() ||
      typeof r.amountText !== "string" ||
      (r.correctedAmount != null &&
        (!positive(r.correctedAmount.value) ||
          !["克", "毫升", "份"].includes(r.correctedAmount.unit))) ||
      !r.amountText.trim())
  )
    fail("待核对摄入记录无效");
  if (kind === "batchAdjustments") {
    const b = state.batches.find((b) => b.id === r.batchId);
    if (
      !b ||
      !validDate(r.date) ||
      r.date < b.date ||
      !["送出", "丢弃"].includes(r.kind) ||
      !positive(r.batchPortions) ||
      r.batchPortions > b.servings + PORTION_TOLERANCE ||
      (!b.cookedGrams && Math.abs(r.batchPortions * 100 - Math.round(r.batchPortions * 100)) > 1e-7)
    )
      fail("送出或丢弃的份量与制作记录不符");
  }
  if (kind === "meals") {
    if (!validDate(r.date) || !["早餐", "午餐", "晚餐", "加餐"].includes(r.meal))
      fail("餐次或日期无效");
    items(r.items, !r.batchId && !r.recipeId);
    if (r.batchId) {
      const b = state.batches.find((b) => b.id === r.batchId);
      if (
        !b ||
        !positive(r.batchPortions) ||
        r.date < b.date ||
        (r.batchUnit === "g" && !b.cookedGrams)
      )
        fail("摄入与制作记录不匹配");
    }
  }
  if (kind === "weights" || kind === "measurements") {
    if (!validDate(r.date) || !positive(r.value)) fail("测量数值或日期无效");
  }
  if (kind === "plans") plan(r);
  if (kind === "customFoods") {
    if (!validDate(r.date)) fail("自建食品日期无效");
    labelFood(r);
  }
  if (kind === "workouts") {
    if (
      r.recoveredSession != null &&
      (typeof r.recoveredSession !== "string" || !r.recoveredSession)
    )
      fail("原训练编号无效");
    if (!validDate(r.date) || !positive(r.duration) || !Number.isInteger(r.sets) || r.sets < 0)
      fail("活动时间或组数无效");
    if (r.moves && (!Array.isArray(r.moves) || r.moves.some((id) => !exerciseIds.has(id))))
      fail("活动包含无法识别的动作");
    if (r.prescription) {
      const keys = moves(r.prescription);
      if (
        !Array.isArray(r.completedSets) ||
        r.completedSets.some(
          (m) =>
            !keys.has(m?.key) ||
            (m.reps != null && (!Number.isInteger(m.reps) || m.reps < 1 || m.reps > 100)),
        )
      )
        fail("实际完成组与训练快照不符");
    }
  }
  if (!history) {
    if (r.corrections != null && !list(r.corrections)) fail("更正历史无效");
    for (const c of r.corrections || []) {
      if (c?.before?.id !== r.id) fail("更正历史与记录不符");
      if (kind === "customFoods" && (c.before.basis === "100ml") !== (r.basis === "100ml"))
        fail("自建食品更正前后的计量单位不一致");
      record(kind, c.before, state, true);
    }
  }
}
// Anything shown as text must be text: an object here would stop the page from rendering.
const optText = (value) => value == null || typeof value === "string";
const textFields = [
  "brand",
  "title",
  "name",
  "note",
  "source",
  "meal",
  "amountText",
  "originalAmountText",
  "kind",
  "unit",
  "comparator",
  "reference",
  "originalText",
  "location",
  "status",
  "type",
  "time",
  "quantityMethod",
  "date",
];
function displayText(r) {
  if (!r || typeof r !== "object") fail("记录结构无效");
  for (const key of textFields) if (!optText(r[key])) fail("记录中的文字字段无效");
  for (const c of Array.isArray(r.corrections) ? r.corrections : [])
    if (c?.before) displayText(c.before);
}
function displayFields(s) {
  const p = s.profile;
  if (
    !p ||
    typeof p !== "object" ||
    !["goal", "preference", "constraints", "sex", "activity"].every((k) => optText(p[k]))
  )
    fail("档案资料无效");
  for (const k of [
    "height",
    "targetWeight",
    "kcal",
    "proteinTarget",
    "fiberTarget",
    "sodiumLimit",
    "birthYear",
  ])
    if (p[k] != null && p[k] !== "" && !Number.isFinite(p[k])) fail("档案数值无效");
  for (const key of [
    "meals",
    "batchAdjustments",
    "pendingMeals",
    "weights",
    "measurements",
    "workouts",
    "indicators",
    "customFoods",
    "reports",
    "plans",
    "batches",
    "combos",
    "family",
    "changes",
  ])
    for (const r of s[key] || []) displayText(r);
  for (const d of s.deletedRecords || []) displayText(d?.record);
  for (const key of ["saved", "shopping", "sharedRecipes"])
    if ((s[key] || []).some((id) => typeof id !== "string")) fail("菜谱列表无效");
  for (const c of s.changes || [])
    if (!optText(c.reason) || !optText(c.explanation)) fail("调整记录无效");
  for (const v of Object.values(s.water || {}))
    if (!Number.isFinite(v) || v < 0) fail("饮水记录无效");
  if (
    s.waterTotals != null &&
    (typeof s.waterTotals !== "object" ||
      Array.isArray(s.waterTotals) ||
      Object.entries(s.waterTotals).some(
        ([day, value]) => !validDate(day) || !Number.isFinite(value) || value < 0,
      ))
  )
    fail("饮水更正无效");
  for (const v of Object.values(s.moods || {})) if (typeof v !== "string") fail("状态记录无效");
  for (const v of Object.values(s.completeness || {}))
    if (!["partial", "complete", "review"].includes(v)) fail("记录完整度无效");
  for (const chat of Object.values(s.chats || {})) {
    if (!chat || !Array.isArray(chat.messages) || !optText(chat.draft)) fail("对话记录无效");
    for (const m of chat.messages)
      if (!m || typeof m.text !== "string" || (m.foodRefs || []).some((f) => !optText(f?.name)))
        fail("对话记录无效");
  }
  for (const [key, value] of Object.entries(s.settings || {}))
    if (value != null && !["string", "boolean", "number"].includes(typeof value))
      fail("设置无效：" + key);
}
export function validateProfileRecords(s, { recoverRoundedShares = false } = {}) {
  displayFields(s);
  for (const key of [
    "settings",
    "chats",
    "water",
    "moods",
    "completeness",
    "cookingDrafts",
    "shoppingChecked",
    "ingredientChecks",
  ])
    if (!s[key] || typeof s[key] !== "object" || Array.isArray(s[key]))
      fail("档案偏好或记录结构无效");
  for (const key of [
    "changes",
    "saved",
    "shopping",
    "sharedRecipes",
    "family",
    "combos",
    "deletedRecords",
  ])
    if (!list(s[key])) fail("档案列表无效");
  for (const d of Object.values(s.cookingDrafts)) {
    if (
      !d ||
      (d.cookedDate != null && typeof d.cookedDate !== "string") ||
      (d.cookedWeight != null && typeof d.cookedWeight !== "string") ||
      typeof d.id !== "string" ||
      !d.id ||
      !Number.isInteger(d.step) ||
      d.step < 0 ||
      d.step > 99 ||
      !positive(d.startedAt) ||
      !Number.isFinite(d.pausedMs) ||
      d.pausedMs < 0 ||
      (d.pausedAt != null && (!positive(d.pausedAt) || d.pausedAt < d.startedAt))
    )
      fail("做菜进度或计时无效");
  }
  for (const [collection, personal] of [
    [s.recipeDrafts, false],
    [s.customRecipes, true],
  ]) {
    if (collection == null) continue;
    if (typeof collection !== "object" || Array.isArray(collection)) fail("自选配方无效");
    for (const [id, draft] of Object.entries(collection)) {
      if (
        personal &&
        (!/^own-[a-zA-Z0-9_-]+$/.test(id) ||
          draft?.id !== id ||
          draft.type !== "自创菜谱" ||
          typeof draft.name !== "string" ||
          !draft.name.trim() ||
          draft.name.length > 60 ||
          !Array.isArray(draft.steps) ||
          draft.steps.length > 30 ||
          draft.steps.some((step) => typeof step !== "string" || !step.trim()) ||
          draft.steps.join("\n").length > 3000 ||
          (draft.archived != null && typeof draft.archived !== "boolean") ||
          draft.image != null ||
          draft.time != null ||
          draft.subtitle != null)
      )
        fail("自创菜谱名称或做法无效");
      if (!personal && id.startsWith("own-")) fail("自创菜谱不能同时作为内置配方");
      if (
        !Number.isInteger(draft?.servings) ||
        draft.servings < 1 ||
        draft.servings > 12 ||
        !list(draft.ingredients) ||
        !draft.ingredients.length
      )
        fail("自选配方份数或用料无效");
      const ids = new Set();
      for (const i of draft.ingredients) {
        if (
          !i ||
          typeof i.foodId !== "string" ||
          ids.has(i.foodId) ||
          !positive(i.grams) ||
          (personal && (i.grams < 0.001 || i.grams > 100000))
        )
          fail("自选用料重复或重量无效");
        ids.add(i.foodId);
        if (i.snapshot) {
          if (
            i.snapshot.id !== i.foodId ||
            typeof i.snapshot.name !== "string" ||
            !optText(i.snapshot.state)
          )
            fail("自选食材来源无效");
          items([i]);
        } else if (personal || !defaultFoodIds.has(i.foodId)) fail("自选食材缺少来源");
      }
    }
  }
  for (const checks of Object.values(s.ingredientChecks)) {
    if (
      !checks ||
      typeof checks !== "object" ||
      Array.isArray(checks) ||
      Object.values(checks).some((v) => !positive(v))
    )
      fail("备料勾选数量无效");
  }
  for (const grams of Object.values(s.shoppingChecked))
    if (!positive(grams)) fail("备餐勾选数量无效");
  if (
    s.shoppingServings != null &&
    (typeof s.shoppingServings !== "object" ||
      Array.isArray(s.shoppingServings) ||
      Object.values(s.shoppingServings).some((n) => !Number.isInteger(n) || n < 1 || n > 12))
  )
    fail("备餐份数无效");
  for (const b of s.batches) {
    if (
      !validDate(b.date) ||
      !positive(b.servings) ||
      (b.cookedGrams != null &&
        (!positive(b.cookedGrams) || b.cookedGrams < 0.1 || b.cookedGrams > 100000)) ||
      (b.reservedPortions != null &&
        (!Number.isFinite(b.reservedPortions) ||
          b.reservedPortions < 0 ||
          b.reservedPortions > Math.max(b.servings, b.reviewTotal || 0) + PORTION_TOLERANCE)) ||
      (b.reviewTotal != null && (!positive(b.reviewTotal) || b.reviewTotal <= b.servings))
    )
      fail("制作日期或份量无效");
    items(b.items);
  }
  for (const kind of recordLists) {
    if (kind === "batchAdjustments" && s[kind] === undefined) continue;
    if (!list(s[kind])) fail("档案列表无效");
    for (const r of s[kind]) record(kind, r, s);
  }
  const usedByBatch = new Map();
  for (const m of [...s.meals, ...(s.batchAdjustments || [])])
    if (m.batchId) usedByBatch.set(m.batchId, (usedByBatch.get(m.batchId) || 0) + m.batchPortions);
  for (const b of s.batches) {
    const used = usedByBatch.get(b.id) || 0;
    const held = Object.values(b.syncHeld || {});
    if (
      b.syncPortions != null &&
      (!list(b.syncPortions) ||
        b.syncPortions.some(
          (entry) =>
            !entry ||
            typeof entry.member !== "string" ||
            typeof entry.id !== "string" ||
            typeof entry.at !== "string" ||
            !Number.isFinite(entry.portions) ||
            entry.portions < 0,
        ))
    )
      fail("分餐同步记录无效");
    if (held.some((v) => !Number.isFinite(v) || v < 0)) fail("制作份量记录无效");
    const other = (b.reservedPortions || 0) + held.reduce((n, v) => n + v, 0);
    const total = used + other;
    // An old single-profile backup could contain the precise reservation,
    // while the family member was offered a remainder rounded to 0.01 serving.
    // Only recover that rounding gap on import, never during a new merge.
    if (
      recoverRoundedShares &&
      b.reviewTotal == null &&
      used > 0 &&
      other > 0 &&
      total > b.servings + PORTION_TOLERANCE &&
      (used === Number((b.servings - other).toFixed(2)) ||
        other === Number((b.servings - used).toFixed(2)))
    ) {
      b.reviewTotal = portionTotal(total);
    }
    if (
      total > b.servings + PORTION_TOLERANCE &&
      (!other || !b.reviewTotal || Math.abs(total - b.reviewTotal) > PORTION_TOLERANCE)
    )
      fail("摄入份量超过本次制作");
  }
  for (const c of s.combos) items(c.items, true);
  const deleted = new Set();
  for (const d of s.deletedRecords) {
    if (!d || !recordLists.includes(d.kind)) fail("已删除记录无效");
    if (
      d.duplicateOf != null &&
      (!["meals", "workouts"].includes(d.kind) ||
        typeof d.duplicateOf !== "string" ||
        !d.duplicateOf)
    )
      fail("重复记录的关联编号无效");
    record(d.kind, d.record, s);
    const key = d.kind + ":" + d.record.id;
    if (deleted.has(key) || s[d.kind].some((r) => r.id === d.record.id))
      fail("已删除记录重复或仍在使用");
    deleted.add(key);
  }
  const active = s.activeWorkout;
  if (active) {
    if (
      typeof active.id !== "string" ||
      !positive(active.startedAt) ||
      (active.pausedMs != null && (!Number.isFinite(active.pausedMs) || active.pausedMs < 0)) ||
      (active.pausedAt != null &&
        (!positive(active.pausedAt) || active.pausedAt < active.startedAt))
    )
      fail("训练计时状态无效");
    const keys = moves(
      active.prescription || active.moves?.map((exerciseId) => ({ exerciseId, sets: 2, reps: 5 })),
    );
    if (
      !Array.isArray(active.checked) ||
      new Set(active.checked).size !== active.checked.length ||
      active.checked.some((k) => !keys.has(k))
    )
      fail("已完成组与训练安排不符");
    if (
      active.actualReps != null &&
      (typeof active.actualReps !== "object" ||
        Array.isArray(active.actualReps) ||
        Object.entries(active.actualReps).some(
          ([key, n]) => !active.checked.includes(key) || !Number.isInteger(n) || n < 1 || n > 100,
        ))
    )
      fail("实际次数与已完成组不符");
    const rest = active.manualRest;
    if (rest && (!active.checked.includes(rest.key) || !positive(rest.untilElapsed)))
      fail("休息计时与已完成组不符");
    const f = active.follow;
    if (f) {
      if (
        !positive(f.startedAt) ||
        !positive(f.work) ||
        !positive(f.rest) ||
        !Number.isFinite(f.pausedMs) ||
        f.pausedMs < 0 ||
        (f.pausedAt != null && (!positive(f.pausedAt) || f.pausedAt < f.startedAt)) ||
        !Array.isArray(f.queue) ||
        !f.queue.length ||
        new Set(f.queue.map((q) => q?.key)).size !== f.queue.length ||
        f.queue.some((q) => !keys.has(q?.key) || !q.key.startsWith(q.exerciseId + "-"))
      )
        fail("跟练计时或动作队列无效");
    }
  }
}
