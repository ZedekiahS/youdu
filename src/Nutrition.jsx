import {
  cookingProgress,
  finishCooking,
  validCookedWeight,
  checkIngredient,
  reconcileShoppingChecks,
  resetPreparationChecks,
  recipeAmounts,
} from "./preparation-state.js";
import { sessionElapsed, pauseSession, resumeSession } from "./follow-clock.js";
import { PendingEntry, PendingFood, PendingNotice, PendingMatch } from "./PendingFood";
import { pendingInRange } from "./pending-food";
import { FoodLibrary } from "./FoodLibrary";
import { GramInput } from "./GramInput";
import { matchesWords } from "./catalog-core.js";
import { mealSlotNow } from "./day-clock.js";
import { addRecipePlan } from "./plan-state.js";
import { keepSearch, keptSearch } from "./kept-search.js";
import { LABEL_SOURCE } from "./label-food.js";
import { RecipeIngredientPicker } from "./RecipeIngredientPicker";
import { RecipeEditor, RecipeComparison } from "./RecipeEditor";
import { portionItems } from "./workflows";
import { RemoveRecord, DeletedRecords, RecoveredReview } from "./RecordRecovery";
import { checkLabels, CommonMeals, RecentMeals, CopyMealSlot } from "./NutritionTrace";
import { reviewLabels } from "./quick-log.js";
import { TargetBars } from "./TargetBars";
import React, { useState, useEffect } from "react";
import {
  Plus,
  Minus,
  ArrowRight,
  ArrowLeft,
  ArrowSquareOut,
  BookmarkSimple,
  CookingPot,
  Clock,
  Play,
  Users,
  Basket as ShoppingBasket,
  MagnifyingGlass,
  X,
  Sparkle,
  Check,
} from "@phosphor-icons/react";
import { TODAY, foodById, recipes, recipeById, totals, uid, snapshotItems } from "./model";
import { PreparedList } from "./Prepared";
import { DateInput, RecordContext } from "./DateInput";
import { Btn, Section, Empty, Note, Nutri, fmt } from "./ui";
import {
  amountUnit,
  perServing,
  missingSources,
  nutrientLabels,
  nutrientReading,
} from "./nutrition-core.js";
const ingredientFood = (item) => item.snapshot || foodById[item.foodId];
const plainSoy = "tfda-P0700401",
  lightSaltSoy = "tfda-P0700501";
const groupGaps = (keys, gaps) =>
  keys.reduce((g, k) => {
    (g[gaps[k].join("、")] ??= []).push(k);
    return g;
  }, {});
const itemNames = (meal) => meal.items.map((i) => ingredientFood(i).name).join("、");
const energy = (value) => (value == null ? "热量缺失" : fmt(value) + " 千卡");
function recipeEstimate(value) {
  return ["kcal", "sodium", "fiber"]
    .map((key) => {
      const { amount, text, unit } = nutrientReading(value, key);
      if (amount == null) return nutrientLabels[key] + "缺失";
      return (key === "kcal" ? "" : nutrientLabels[key] + " ") + text + " " + unit;
    })
    .join(" · ");
}
function RecipeBookmark({ recipe, state, update, inList = false }) {
  const saved = state.saved.includes(recipe.id);
  return (
    <button
      className="icon-btn recipe-bookmark"
      aria-label={(saved ? "取消收藏" : "收藏菜谱") + (inList ? " " + recipe.name : "")}
      aria-pressed={saved}
      onClick={() =>
        update((s) => {
          s.saved = s.saved.includes(recipe.id)
            ? s.saved.filter((id) => id !== recipe.id)
            : [...s.saved, recipe.id];
        })
      }
    >
      <BookmarkSimple size={21} weight={saved ? "fill" : "regular"} />
    </button>
  );
}
export function FoodPage({ state, go, route, open, update, notify }) {
  const tab = route[1] || "diary";
  // Matching a pending entry starts from the words the person wrote down.
  const [query, setText] = useState(
      () =>
        keptSearch(tab) ??
        (state.pendingMeals.find((m) => m.id === state.recordContext?.pendingId)?.title || ""),
    ),
    [category, setCategory] = useState("全部"),
    [chosenDate, setDate] = useState(route[2] || null);
  const setQuery = (text) => {
    setText(text);
    keepSearch(tab, text);
  };
  const date = chosenDate || TODAY;
  const meals = state.meals.filter((m) => m.date === date);
  const pending = pendingInRange(state, date);
  const intake = tab === "diary" ? totals(meals.flatMap((m) => m.items)) : null;
  // The address holds the diary date, so back and reload return to that day.
  useEffect(() => {
    setDate(route[2] || null);
  }, [route[2]]);
  const diaryDate = chosenDate || state.recordContext?.date;
  const own = Object.values(state.customRecipes || {}).reverse();
  const archived = own.filter((r) => r.archived);
  const allRecipes = [...own.filter((r) => !r.archived), ...recipes];
  const rs = allRecipes.filter(
    (r) =>
      matchesWords(
        [
          r.name,
          r.type,
          ...(state.recipeDrafts?.[r.id]?.ingredients || r.ingredients).map(
            (i) => ingredientFood(i).name,
          ),
        ].join(" "),
        query,
      ) &&
      (category === "全部" ||
        r.type === category ||
        (category === "已收藏" && state.saved.includes(r.id)) ||
        (category === "我的配方" && (state.customRecipes?.[r.id] || state.recipeDrafts?.[r.id]))),
  );
  const noDrafts = category === "我的配方" && !query;
  return (
    <>
      <div className="page-heading">
        <div>
          <h1>饮食与营养</h1>
        </div>
        <Btn kind="secondary" onClick={() => open("shopping")}>
          <ShoppingBasket size={20} />
          备餐清单 {state.shopping.length || ""}
        </Btn>
      </div>
      <div className="tabs">
        {[
          ["diary", "饮食日记"],
          ["foods", "食品营养"],
          ["recipes", "菜谱灵感"],
          ["prepared", "已做好的菜"],
        ].map(([id, name]) => (
          <button
            key={id}
            className={tab === id ? "active" : ""}
            aria-pressed={tab === id}
            onClick={() => {
              setQuery("");
              go(
                "food/" +
                  id +
                  (id === "diary" && diaryDate && diaryDate <= TODAY ? "/" + diaryDate : ""),
                id === "diary"
                  ? undefined
                  : tab === "diary" && chosenDate && chosenDate < TODAY
                    ? { date: chosenDate, meal: mealSlotNow() }
                    : state.recordContext,
              );
            }}
          >
            {name}
          </button>
        ))}
      </div>
      {tab !== "diary" && (
        <>
          <RecordContext state={state} />
          <PendingMatch state={state} update={update} />
        </>
      )}
      {tab === "diary" && (
        <>
          <div className="row-between diary-toolbar">
            <label className="inline-date">
              记录日期
              <input
                aria-label="饮食日记日期"
                type="date"
                max={TODAY}
                value={date}
                onChange={(e) => {
                  const value = e.target.value;
                  setDate(value);
                  // Typing 27 also emits 02. Replace that intermediate address
                  // even when 27 is in the future so it cannot restore 02.
                  go("food/diary" + (value ? "/" + value : ""), undefined, true);
                }}
              />
            </label>
            <div className="diary-actions">
              <Btn disabled={date > TODAY} onClick={() => go("assistant/meal/" + date)}>
                <Sparkle size={18} />
                拍照或一句话记餐
              </Btn>
              <Btn
                kind="secondary"
                disabled={date > TODAY}
                onClick={() => {
                  go("food/foods", { date, meal: mealSlotNow() });
                }}
              >
                <Plus size={18} />
                添加食品
              </Btn>
            </div>
          </div>
          {state.meals.some((m) => m.date > TODAY) && (
            <Section title="待更正的饮食日期" sub="这些记录晚于今天，请核对实际日期或删除误记。">
              {state.meals
                .filter((m) => m.date > TODAY)
                .map((m) => (
                  <div className="diary-entry" key={m.id}>
                    <span>
                      {m.date} · {m.meal} · {m.title}
                    </span>
                    <button className="text-link" onClick={() => open("editMeal", { entry: m })}>
                      更正日期
                    </button>
                    <RemoveRecord kind="meals" record={m} update={update} notify={notify} />
                  </div>
                ))}
            </Section>
          )}
        </>
      )}
      {tab === "prepared" ? (
        <PreparedList state={state} go={go} update={update} notify={notify} />
      ) : tab !== "diary" ? (
        <>
          {tab === "recipes" ? (
            <>
              <div className="recipe-tools">
                <div className="search-field">
                  <MagnifyingGlass size={21} aria-hidden="true" />
                  <input
                    name="recipe-search"
                    autoComplete="off"
                    aria-label="搜索菜谱"
                    placeholder="搜索菜名或食材"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                  />
                  {query && (
                    <button className="icon-btn" aria-label="清除搜索" onClick={() => setQuery("")}>
                      <X size={17} />
                    </button>
                  )}
                </div>
                {[
                  ["我的配方", CookingPot],
                  ["已收藏", BookmarkSimple],
                ].map(([label, Icon]) => (
                  <button
                    key={label}
                    aria-pressed={category === label}
                    onClick={() => setCategory(category === label ? "全部" : label)}
                  >
                    <Icon size={19} weight={category === label ? "fill" : "regular"} />
                    {label}
                  </button>
                ))}
                <button className="new-recipe" onClick={() => go("recipe/new")}>
                  <Plus size={18} />
                  新建菜谱
                </button>
              </div>
              <div className="chips recipe-types" role="group" aria-label="菜谱分类">
                {["全部", ...new Set(allRecipes.map((r) => r.type))].map((c) => (
                  <button
                    key={c}
                    className={category === c ? "selected" : ""}
                    aria-pressed={category === c}
                    onClick={() => setCategory(c)}
                  >
                    {c}
                  </button>
                ))}
              </div>
              {!query &&
                ["全部", "我的配方"].includes(category) &&
                Object.entries(state.recipeEdits || {}).map(([path, d]) => (
                  <button key={path} className="source-row" onClick={() => go("recipe/" + path)}>
                    <strong>继续编辑 · {d.name || "未命名菜谱"}</strong>
                    <span>本机草稿 →</span>
                  </button>
                ))}
              <div className="recipe-grid">
                {rs.map((r, index) => {
                  const draft = state.recipeDrafts?.[r.id] || r;
                  const kcal = totals(recipeAmounts(r, draft)).kcal;
                  return (
                    <article className="recipe-card" key={r.id}>
                      <button className="recipe-open" onClick={() => go("recipe/" + r.id)}>
                        {r.image ? (
                          <img
                            src={r.image}
                            alt=""
                            loading={index < 3 ? "eager" : "lazy"}
                            decoding="async"
                          />
                        ) : (
                          <div className="recipe-art personal-art">
                            <CookingPot size={52} weight="duotone" />
                            <span>{r.type}</span>
                          </div>
                        )}
                        <div className="recipe-card-body">
                          {draft !== r && <span className="recipe-custom">我的配方</span>}
                          <h2>{r.name}</h2>
                          <div className="card-meta">
                            {r.time && (
                              <span>
                                <Clock size={16} />
                                {r.time} 分钟
                              </span>
                            )}
                            <span>
                              <Users size={16} />
                              {draft.servings} 人份
                            </span>
                            <strong>
                              {kcal == null
                                ? "热量缺失"
                                : "约 " + energy(kcal / draft.servings) + "/份"}
                            </strong>
                          </div>
                        </div>
                      </button>
                      <RecipeBookmark recipe={r} state={state} update={update} inList />
                    </article>
                  );
                })}
              </div>
              {!rs.length && (
                <Empty
                  title={noDrafts ? "还没有自选配方" : "没有找到这道菜"}
                  text={
                    noDrafts
                      ? "新建菜谱，或调整已有菜谱的用料和份数，就能在这里找到。"
                      : "试试其他关键词或分类。"
                  }
                />
              )}
              {category === "我的配方" && archived.length > 0 && (
                <details className="panel archived-recipes">
                  <summary>已归档的菜谱（{archived.length}）</summary>
                  {archived.map((r) => (
                    <div key={r.id} className="row-between">
                      <span>{r.name}</span>
                      <button
                        className="text-link"
                        onClick={() => {
                          if (
                            update((s) => {
                              delete s.customRecipes[r.id].archived;
                            })
                          ) {
                            setQuery("");
                            notify("已恢复到我的配方");
                          }
                        }}
                      >
                        恢复
                      </button>
                    </div>
                  ))}
                </details>
              )}
            </>
          ) : (
            <>
              {!query && <RecentMeals state={state} open={open} />}
              <FoodLibrary
                state={state}
                recipes={allRecipes}
                onCreate={() => open("labelFood", { name: query.trim() })}
                query={query}
                setQuery={setQuery}
                fallback={
                  <PendingFood
                    state={state}
                    update={update}
                    notify={notify}
                    go={go}
                    date={date}
                    query={query}
                  />
                }
              />
              <DeletedRecords kind="customFoods" state={state} update={update} notify={notify} />
            </>
          )}
        </>
      ) : date > TODAY ? (
        <Note tone="warning">
          摄入日期不能晚于今天。
          <button
            className="text-link"
            onClick={() => {
              setDate(null);
              go("food/diary", undefined, true);
            }}
          >
            回到今天
          </button>
        </Note>
      ) : (
        <>
          <PendingNotice state={state} from={date} />
          <RecoveredReview kind="meals" state={state} update={update} notify={notify} />
          <div className="diary-layout">
            <div className="diary-meals">
              {["早餐", "午餐", "晚餐", "加餐"].map((meal) => {
                const entries = meals.filter((m) => m.meal === meal);
                const waiting = pending.filter((m) => m.meal === meal);
                return (
                  <Section
                    key={meal}
                    title={meal}
                    action={
                      <button
                        className="text-link"
                        aria-label={`添加${meal}记录`}
                        onClick={() => {
                          go("food/foods", { date, meal });
                        }}
                      >
                        <Plus size={17} />
                        添加
                      </button>
                    }
                  >
                    {entries.map((m) => (
                      <div className="diary-entry" key={m.id}>
                        <button className="entry-main" onClick={() => go("meal/" + m.id)}>
                          <strong>{m.title}</strong>
                          {(m.items.length > 1 || itemNames(m) !== m.title) && (
                            <span>{itemNames(m)}</span>
                          )}
                        </button>
                        <strong>
                          {fmt(totals(m.items).kcal)}
                          <small> 千卡</small>
                        </strong>
                        <RemoveRecord kind="meals" record={m} update={update} notify={notify} />
                      </div>
                    ))}
                    {waiting.map((m) => (
                      <PendingEntry key={m.id} entry={m} go={go} update={update} notify={notify} />
                    ))}
                    {!entries.length && !waiting.length && (
                      <>
                        <p className="muted empty-line">还没有记录</p>
                        <CopyMealSlot
                          open={open}
                          state={state}
                          date={date}
                          slot={meal}
                          update={update}
                          notify={notify}
                        />
                      </>
                    )}
                  </Section>
                );
              })}
              <div className="manual-record">
                <PendingFood state={state} update={update} notify={notify} go={go} date={date} />
              </div>
              <DeletedRecords kind="pendingMeals" state={state} update={update} notify={notify} />
              <DeletedRecords kind="meals" state={state} update={update} notify={notify} />
            </div>
            <div className="diary-summary">
              <Section title="当日已记录营养" sub="记录不完整时，不对全天摄入下结论">
                {!meals.length && pending.length > 0 ? (
                  <p className="muted">核对食品和份量后，这里会显示营养数值。</p>
                ) : (
                  <>
                    <Nutri value={intake} detailed />
                    <TargetBars
                      profile={state.profile}
                      value={intake}
                      showCurrentLabel={date < TODAY}
                    />
                  </>
                )}
                <label className="form">
                  这一天的记录完整度
                  <select
                    aria-label="记录完整度"
                    disabled={pending.length > 0}
                    value={pending.length ? "partial" : state.completeness?.[date] || "partial"}
                    onChange={(e) =>
                      update((s) => {
                        s.completeness ||= {};
                        s.completeness[date] = e.target.value;
                      })
                    }
                  >
                    <option value="partial">
                      {pending.length ? "请先核对当天饮食" : "部分记录"}
                    </option>
                    <option value="complete" disabled={pending.length > 0}>
                      我已完整记录
                    </option>
                    <option value="review" disabled>
                      记录已变更，请重新确认
                    </option>
                  </select>
                </label>
              </Section>
              <RecentMeals state={state} open={(type, props) => open(type, { ...props, date })} />
              <CommonMeals
                state={state}
                update={update}
                notify={notify}
                open={(type, props) => open(type, { ...props, date })}
              />
            </div>
          </div>
        </>
      )}
    </>
  );
}
const mealTimes = { 早餐: "07:30", 午餐: "12:00", 加餐: "15:30", 晚餐: "18:30" };
function RecipePlanning({ recipe, context, update, notify }) {
  const [scheduling, setScheduling] = useState(false);
  function add(shopping, date, time) {
    const messages = [];
    const saved = update((s) => {
      if (date) messages.push(addRecipePlan(s, recipe, uid(), date, time));
      if (shopping) {
        if (s.shopping.includes(recipe.id)) messages.push("已在备餐清单");
        else {
          s.shopping.push(recipe.id);
          reconcileShoppingChecks(s, recipeById);
          messages.push("已加入备餐清单");
        }
      }
    });
    if (saved) {
      setScheduling(false);
      notify(messages.join("，") + "，未计入摄入");
    }
  }
  return (
    <>
      <div className="row-between">
        <button className="text-link" onClick={() => add(true)}>
          只加备餐清单
        </button>
        <button
          className="text-link"
          aria-expanded={scheduling}
          onClick={() => setScheduling(!scheduling)}
        >
          {scheduling ? "收起安排" : "安排日期和餐次"}
        </button>
      </div>
      {scheduling ? (
        <form
          className="form"
          onSubmit={(e) => {
            e.preventDefault();
            const fields = new FormData(e.currentTarget);
            add(e.nativeEvent.submitter?.value === "both", fields.get("date"), fields.get("time"));
          }}
        >
          <div className="form-grid">
            <label>
              计划日期
              <DateInput name="date" defaultValue={context?.date} max="9999-12-31" required />
            </label>
            <label>
              餐次
              <select name="time" defaultValue={mealTimes[context?.meal] || mealTimes.晚餐}>
                {Object.entries(mealTimes).map(([meal, time]) => (
                  <option key={meal} value={time}>
                    {meal} · {time}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="recipe-actions">
            <Btn kind="secondary" type="submit">
              只加计划
            </Btn>
            <Btn type="submit" value="both">
              计划和清单
            </Btn>
          </div>
        </form>
      ) : (
        <button className="add-inline" onClick={() => add(true, TODAY, mealTimes.晚餐)}>
          加入今日计划与备餐清单
        </button>
      )}
    </>
  );
}
export function RecipePage({ state, go, route, open, update, notify }) {
  const chatAt = route.indexOf("chat"),
    chatKey = chatAt >= 0 ? route[chatAt + 1] : null;
  const own = state.customRecipes?.[route[1]];
  const r = own || recipeById[route[1]];
  const [tab, setTab] = useState("用料"),
    [picker, setPicker] = useState(null),
    [portion, setPortion] = useState("1");
  const [original] = useState(() => r && perServing(totals(r.ingredients), r.servings));
  if (route[1] === "new" || (own && route[2] === "edit") || (r && route[2] === "copy"))
    return (
      <RecipeEditor
        state={state}
        recipe={r}
        copy={route[2] === "copy"}
        open={open}
        go={go}
        update={update}
        notify={notify}
      />
    );
  if (!r)
    return (
      <Empty
        title="没有找到这份菜谱"
        action={<Btn onClick={() => go("food/recipes")}>回到菜谱</Btn>}
      />
    );
  const draft = own ||
    state.recipeDrafts?.[r.id] || { servings: r.servings, ingredients: r.ingredients };
  const { servings, ingredients } = draft;
  const setDraft = (fn) =>
    update((s) => {
      if (own) {
        const d = s.customRecipes[r.id];
        const before = d.servings;
        fn(d);
        if (before !== d.servings)
          for (const i of d.ingredients) i.grams = (i.grams * d.servings) / before;
      } else {
        s.recipeDrafts ??= {};
        s.recipeDrafts[r.id] ??= structuredClone(draft);
        fn(s.recipeDrafts[r.id]);
      }
      resetPreparationChecks(s, r.id, recipeById);
    });
  const scaled = recipeAmounts(r, draft);
  const n = totals(scaled);
  const labels = reviewLabels(state, ingredients);
  const updated = labels.changes.some((c) => c.replacement)
    ? totals(recipeAmounts(r, { servings, ingredients: labels.latest }))
    : null;
  function updateLabels(useLatest) {
    if (!useLatest) return;
    const saved = setDraft((d) => {
      // Built-in drafts keep amounts at the original yield, not the displayed scale.
      d.ingredients = labels.latest;
    });
    if (saved) notify("配方已更新，已有的制作和饮食记录保持不变");
  }
  const per = perServing(n, servings);
  const gaps = missingSources(scaled, foodById);
  const amount = Number(portion);
  const validAmount =
    Number.isFinite(amount) &&
    amount >= 0.01 &&
    amount <= servings &&
    Math.abs(amount * 100 - Math.round(amount * 100)) < 1e-7;
  const personal = validAmount ? totals(portionItems({ items: scaled, servings }, amount)) : null;
  const changed =
    ingredients.length !== r.ingredients.length ||
    ingredients.some(
      (i, index) =>
        i.foodId !== r.ingredients[index]?.foodId || i.grams !== r.ingredients[index]?.grams,
    );
  function chooseFood(food, grams, replaceId) {
    const saved = setDraft((d) => {
      const [item] = snapshotItems([
        { foodId: food.id, grams: (grams * r.servings) / d.servings, snapshot: food },
      ]);
      if (replaceId !== food.id && d.ingredients.some((i) => i.foodId === food.id))
        throw Error("这项食材已在用料中。");
      if (replaceId) {
        const index = d.ingredients.findIndex((i) => i.foodId === replaceId);
        if (index < 0) throw Error("原食材已移除，请重新选择。");
        d.ingredients[index] = item;
      } else d.ingredients.push(item);
    });
    if (saved) setPicker(null);
  }
  return (
    <>
      {chatKey && (
        <button
          className="back-link"
          onClick={() =>
            go(
              "assistant/" +
                (decodeURIComponent(chatKey) === "general" ? "" : decodeURIComponent(chatKey)),
            )
          }
        >
          返回 AI 对话
        </button>
      )}
      <button className="back-link" onClick={() => go("food/recipes", state.recordContext)}>
        <ArrowLeft />
        菜谱灵感
      </button>
      <RecordContext state={state} />
      <div className="recipe-detail">
        <div className="recipe-visual">
          {r.image ? (
            <img src={r.image} alt={`${r.name}成品示意图`} />
          ) : (
            <div className="large-food-art personal-art">
              <CookingPot size={85} weight="duotone" />
              <span>{ingredients.length} 种食材</span>
            </div>
          )}
          <span>
            {own ? "本人创建" : changed ? "原配方示意" : "有度自编配方"}
            {r.image ? " · AI 生成图片" : ""}
          </span>
        </div>
        <div className="recipe-summary">
          <div className="row-between">
            <span className="eyebrow">
              {r.type}
              {state.recipeDrafts?.[r.id] && " · 我的配方"}
            </span>
            <RecipeBookmark recipe={r} state={state} update={update} />
          </div>
          <h1>{r.name}</h1>
          {own ? (
            <button className="text-link" onClick={() => go("recipe/" + r.id + "/edit")}>
              编辑菜谱
            </button>
          ) : (
            <p>{r.subtitle}</p>
          )}
          <button className="text-link" onClick={() => go("recipe/" + r.id + "/copy")}>
            复制为新菜谱
          </button>
          <div className="card-meta">
            {r.time && (
              <>
                <Clock size={19} />
                {r.time} 分钟<span>·</span>
              </>
            )}
            <Users size={19} />
            {servings} 人份
          </div>
          <div className="serving-row">
            <strong>准备几人份</strong>
            <div className="stepper">
              <button
                aria-label="减少人数"
                disabled={servings <= 1}
                onClick={() =>
                  setDraft((d) => {
                    d.servings--;
                  })
                }
              >
                <Minus />
              </button>
              <strong>{servings}</strong>
              <button
                aria-label="增加人数"
                disabled={servings >= 12}
                onClick={() =>
                  setDraft((d) => {
                    d.servings++;
                  })
                }
              >
                <Plus />
              </button>
            </div>
          </div>
          <Nutri value={per} compact detailed />
          <div className="row-between">
            <span className="muted caption">每份营养估算 · 配方等分</span>
            <button className="text-link" onClick={() => setTab("营养与来源")}>
              查看依据
              <ArrowRight size={15} />
            </button>
          </div>
          <div className="recipe-estimate">
            <div className="row-between">
              <strong>整道菜 · {servings} 份</strong>
              <span>{recipeEstimate(n)}</span>
            </div>
            <label className="recipe-amount">
              我预计吃
              <input
                aria-label="预计吃几份"
                type="number"
                min="0.01"
                max={servings}
                step="0.01"
                value={portion}
                onChange={(e) => setPortion(e.target.value)}
              />{" "}
              份
            </label>
            <output aria-live="polite">
              {personal
                ? "预计摄入 " + recipeEstimate(personal)
                : "请输入 0.01 至 " + servings + " 份，最多两位小数。"}
            </output>
          </div>
        </div>
        <div className="recipe-commands">
          {labels.changes.length > 0 && (
            <Note>
              {updated ? (
                <>
                  <strong>食品标签已更正</strong>
                  <div>
                    整道菜 · {nutrientReading(n, "kcal").text} →{" "}
                    {nutrientReading(updated, "kcal").text} 千卡
                  </div>
                  <button
                    className="text-link"
                    onClick={() => checkLabels(state, open, scaled, updateLabels, "更新配方")}
                  >
                    核对并更新配方
                  </button>
                </>
              ) : (
                "食品已移除或计量单位已变，仍按原配方估算。可在用料中替换。"
              )}
            </Note>
          )}
          <div className="recipe-actions">
            <Btn onClick={() => go("cook/" + r.id)}>
              <Play size={18} weight="fill" />
              {state.cookingDrafts?.[r.id] ? "继续做菜" : "开始做菜"}
            </Btn>
            <Btn
              kind="secondary"
              disabled={!validAmount}
              onClick={() =>
                checkLabels(
                  state,
                  open,
                  scaled,
                  (_, items) =>
                    open("meal", {
                      name: r.name,
                      items,
                      recipeId: r.id,
                      servings,
                      portion: amount,
                    }),
                  "本次记录",
                )
              }
            >
              <Plus size={18} />
              记录我吃的
            </Btn>
          </div>
          <RecipePlanning
            recipe={r}
            context={state.recordContext}
            update={update}
            notify={notify}
          />
        </div>
      </div>
      <div className="tabs">
        {["用料", "做法", "营养与来源"].map((t) => (
          <button
            key={t}
            className={tab === t ? "active" : ""}
            aria-pressed={tab === t}
            onClick={() => setTab(t)}
          >
            {t}
          </button>
        ))}
      </div>
      <div className="detail-columns">
        <Section
          title={tab}
          sub={
            tab === "用料" ? "这里是整锅用量。调整用量、换料或去料后，热量随之更新。" : undefined
          }
        >
          {tab === "用料" ? (
            <>
              {scaled.map((i, idx) => {
                const food = ingredientFood(i);
                const swapSoy =
                  i.foodId === plainSoy
                    ? lightSaltSoy
                    : i.foodId === lightSaltSoy
                      ? plainSoy
                      : null;
                return (
                  <React.Fragment key={i.foodId}>
                    <div className="ingredient-row">
                      <input
                        type="checkbox"
                        aria-label={`${food.name}已备齐`}
                        checked={state.ingredientChecks?.[r.id]?.[i.foodId] === i.grams}
                        onChange={(e) =>
                          update((s) =>
                            checkIngredient(s, r.id, i.foodId, i.grams, e.target.checked),
                          )
                        }
                      />
                      <button
                        className="ingredient-name"
                        onClick={() =>
                          go(
                            "food-detail/" +
                              i.foodId +
                              "/recipe/" +
                              r.id +
                              (chatKey ? "/chat/" + chatKey : ""),
                          )
                        }
                      >
                        {food.name}
                        <ArrowSquareOut size={14} />
                        <small>
                          {food.state} · {energy(totals([i]).kcal)}
                        </small>
                      </button>
                      <label className="gram-input">
                        <GramInput
                          aria-label={`${food.name}用量`}
                          value={Number(i.grams.toFixed(4))}
                          unit={amountUnit(food)}
                          min={Math.min(0.1, i.grams)}
                          max={Math.max(5000, i.grams)}
                          onValue={(grams) => {
                            if (grams !== i.grams)
                              setDraft((d) => {
                                d.ingredients[idx].grams = (grams * r.servings) / servings;
                              });
                          }}
                        />
                        {amountUnit(food)}
                      </label>
                    </div>
                    <div className="ingredient-edits">
                      {swapSoy && !scaled.some((row) => row.foodId === swapSoy) && (
                        <button
                          className="text-link"
                          onClick={() => chooseFood(foodById[swapSoy], i.grams, i.foodId)}
                        >
                          {i.foodId === plainSoy ? "换低钠酱油" : "换回淡色酱油"}
                        </button>
                      )}
                      <button
                        className="text-link"
                        aria-label={"替换" + food.name}
                        onClick={() =>
                          setPicker({
                            id: i.foodId,
                            name: food.name,
                            grams: i.grams,
                            basisUnit: food.basisUnit,
                          })
                        }
                      >
                        替换
                      </button>
                      <button
                        className="text-link"
                        disabled={scaled.length === 1}
                        aria-label={"去掉" + food.name}
                        onClick={() =>
                          setDraft((d) => {
                            d.ingredients.splice(idx, 1);
                          })
                        }
                      >
                        去掉
                      </button>
                    </div>
                    {picker?.id === i.foodId && (
                      <RecipeIngredientPicker
                        state={state}
                        open={open}
                        current={picker}
                        ingredients={scaled}
                        onClose={() => setPicker(null)}
                        onPick={(f, g) => chooseFood(f, g, i.foodId)}
                      />
                    )}
                  </React.Fragment>
                );
              })}
              {picker?.id === null ? (
                <RecipeIngredientPicker
                  state={state}
                  open={open}
                  ingredients={scaled}
                  onClose={() => setPicker(null)}
                  onPick={(f, g) => chooseFood(f, g, null)}
                />
              ) : (
                <Btn kind="secondary" onClick={() => setPicker({ id: null })}>
                  <Plus size={18} />
                  添加食材
                </Btn>
              )}
              <p className="recipe-subtotal" aria-live="polite">
                整道菜 {energy(n.kcal)} · 每份 {recipeEstimate(per)}
              </p>
              <RecipeComparison before={original} after={per} />
              <Note>人数按比例调整原料；调味、火候与时间需要根据实际情况判断。</Note>
              {own ? (
                <button
                  className="text-link"
                  onClick={() => {
                    if (
                      update((s) => {
                        s.customRecipes[r.id].archived = !own.archived;
                      })
                    ) {
                      notify(
                        own.archived
                          ? "已恢复到我的配方"
                          : "已归档，可在我的配方中恢复。已做好的菜和饮食记录保留。",
                      );
                      go("food/recipes");
                    }
                  }}
                >
                  {own.archived ? "恢复到我的配方" : "归档菜谱"}
                </button>
              ) : (
                <button
                  className="text-link"
                  onClick={() => {
                    if (
                      update((s) => {
                        if (s.recipeDrafts) delete s.recipeDrafts[r.id];
                        resetPreparationChecks(s, r.id, recipeById);
                      })
                    ) {
                      setPicker(null);
                      setPortion("1");
                    }
                  }}
                >
                  恢复原配方
                </button>
              )}
            </>
          ) : tab === "做法" ? (
            <>
              {changed && <Note>下面是原配方的做法。请按当前用料调整步骤。</Note>}
              {!r.steps.length && <p>还没有填写做法，可在编辑菜谱中补充。</p>}
              {r.steps.map((s, i) => (
                <div className="cooking-step" key={i}>
                  <span>{String(i + 1).padStart(2, "0")}</span>
                  <p>{s}</p>
                </div>
              ))}
            </>
          ) : (
            <>
              <Nutri value={n} detailed />
              <p className="muted">上方为整份配方合计。每份 = 合计 ÷ {servings}。</p>
              {Object.entries(groupGaps(n.missing, gaps)).map(([names, keys]) => (
                <p className="muted" key={names}>
                  {names}未提供{keys.map((k) => nutrientLabels[k]).join("、")}数据。
                </p>
              ))}
              <Note>
                {changed || own
                  ? "当前估算按你选的食材和用量加总。用油按全部吃下计，未扣除锅中残油。"
                  : r.note}
              </Note>
              <h3>计算方式</h3>
              <p className="readable">
                每项食材按实际用量乘以每 100 克或每 100 毫升的营养值再除以 100，最后加总。
                不同生熟状态、品种和品牌不能直接互换，缺失值不按零处理。
              </p>
              {scaled.map((i) => (
                <button
                  className="source-row"
                  key={i.foodId}
                  onClick={() =>
                    go(
                      "food-detail/" +
                        i.foodId +
                        "/recipe/" +
                        r.id +
                        (chatKey ? "/chat/" + chatKey : ""),
                    )
                  }
                >
                  <div>
                    <strong>
                      {ingredientFood(i).name} · {fmt(i.grams, 2)} {amountUnit(ingredientFood(i))} ·{" "}
                      {energy(totals([i]).kcal)}
                    </strong>
                    <p>
                      {ingredientFood(i).sourceId === LABEL_SOURCE
                        ? ingredientFood(i).source
                        : ingredientFood(i).sourceCode
                          ? (ingredientFood(i).sourceLabel || "食药署") +
                            " · " +
                            ingredientFood(i).sourceCode
                          : "USDA · FDC " + ingredientFood(i).fdcId}{" "}
                      · {ingredientFood(i).version}
                    </p>
                  </div>
                  <ArrowRight size={18} />
                </button>
              ))}
            </>
          )}
        </Section>
        <Section className="context-panel" title="把这道菜放进你的生活">
          <div className="context-item">
            <Users size={24} />
            <div>
              <h3>一家人，一起吃</h3>
              <p>先核对实际用料，做好后再为家人记录。</p>
              <button className="text-link" onClick={() => go("cook/" + r.id)}>
                准备这道共餐
                <ArrowRight size={16} />
              </button>
            </div>
          </div>
        </Section>
      </div>
    </>
  );
}
export function CookPage({ state, go, route, open, update, notify }) {
  const [newId] = useState(uid),
    [now, setNow] = useState(Date.now);
  const r = state.customRecipes?.[route[1]] || recipeById[route[1]];
  const progress = cookingProgress(state, route[1], newId, now),
    { cookedDate, cookedWeight = "" } = progress,
    running = progress.pausedAt == null;
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [running]);
  if (!r) return <Empty title="未找到菜谱" />;
  const steps = r.steps.length ? r.steps : ["核对这次的实际用料，做好后再保存。"];
  const step = Math.min(progress.step, steps.length - 1),
    seconds = Math.floor(sessionElapsed(progress, now) / 1000);
  const d = state.recipeDrafts?.[r.id] || { servings: r.servings, ingredients: r.ingredients };
  const items = recipeAmounts(r, d);
  const change = (fn) => {
    const time = Date.now();
    const saved = update((s) => {
      s.cookingDrafts ||= {};
      s.cookingDrafts[r.id] ||= structuredClone(progress);
      fn(s.cookingDrafts[r.id], time);
    });
    if (saved) setNow(time);
    return saved;
  };
  const cookedGrams = Number(cookedWeight);
  const validWeight = cookedWeight === "" || validCookedWeight(cookedGrams);
  const saveBatch = (_, selected) => {
    const saved = update((s) =>
      finishCooking(s, r.id, {
        id: progress.id,
        ownerId: s.profileId,
        recipeId: r.id,
        title: r.name,
        items: snapshotItems(selected),
        servings: d.servings,
        ...(cookedGrams ? { cookedGrams } : {}),
        date: cookedDate ?? TODAY,
        createdAt: new Date().toISOString(),
      }),
    );
    if (!saved) return;
    notify("制作已保存，还没有计入饮食");
    go("batch/" + progress.id);
  };
  const finish = (event) => {
    event.preventDefault();
    if (validWeight) checkLabels(state, open, items, saveBatch, "本次制作");
  };
  return (
    <div className="cook-view">
      <button className="back-link" onClick={() => go("recipe/" + r.id)}>
        <ArrowLeft />
        返回菜谱，保留进度
      </button>
      <div className="eyebrow">
        {r.name} · 当前配方 {d.servings} 人份
      </div>
      <h1>专注眼前这一步</h1>
      <div className="step-progress">
        {steps.map((_, i) => (
          <button
            aria-label={`步骤 ${i + 1}`}
            aria-current={i === step ? "step" : undefined}
            key={i}
            className={i === step ? "active" : i < step ? "done" : ""}
            onClick={() =>
              change((p) => {
                p.step = i;
              })
            }
          >
            {i < step ? <Check size={19} /> : i + 1}
          </button>
        ))}
      </div>
      <section className="cook-panel">
        <span className="eyebrow">
          步骤 {step + 1} / {steps.length}
        </span>
        {d.ingredients.some((i, idx) => i.foodId !== r.ingredients[idx]?.foodId) ||
        d.ingredients.length !== r.ingredients.length ? (
          <p className="muted">原配方步骤，请按下方自选用料调整。</p>
        ) : null}
        <h2>{steps[step]}</h2>
        <div className="cook-ingredients">
          {items.map((i) => (
            <span key={i.foodId}>
              {ingredientFood(i).name} {fmt(i.grams, 2)} {amountUnit(ingredientFood(i))}
            </span>
          ))}
        </div>
        <div className="cook-timer">
          <Clock size={22} />
          <strong role="timer">
            {String(Math.floor(seconds / 60)).padStart(2, "0")}:
            {String(seconds % 60).padStart(2, "0")}
          </strong>
          <Btn
            kind="secondary"
            onClick={() =>
              change((p, time) => (running ? pauseSession(p, time) : resumeSession(p, time)))
            }
          >
            {running ? "暂停计时" : "开始计时"}
          </Btn>
          <button
            className="text-link"
            onClick={() =>
              change((p, time) => {
                p.startedAt = time;
                p.pausedAt = time;
                p.pausedMs = 0;
              })
            }
          >
            重置
          </button>
        </div>
        <p>计时开启后，离开页面仍继续累计；需要停止时请暂停。</p>
        {step === steps.length - 1 && (
          <form id="cooked-weight" className="form" onSubmit={finish}>
            <label>
              制作日期
              <input
                type="date"
                name="date"
                value={cookedDate ?? TODAY}
                onChange={(e) =>
                  change((p) => {
                    p.cookedDate = e.target.value;
                  })
                }
                max={TODAY}
                required
              />
            </label>
            <label>
              整锅实际熟重（克，可选）
              <input
                name="cookedGrams"
                type="number"
                inputMode="decimal"
                min="0.1"
                max="100000"
                step="0.1"
                placeholder="称好后减去锅或容器的重量"
                value={cookedWeight}
                onChange={(e) =>
                  change((p) => {
                    p.cookedWeight = e.target.value;
                  })
                }
              />
            </label>
            <p className="muted" role="status">
              {!validWeight
                ? "请输入 0.1 到 100000 克，最多一位小数。"
                : cookedGrams
                  ? "每 100 克 " + recipeEstimate(perServing(totals(items), cookedGrams / 100))
                  : "填好熟重可按克分餐，留空可按份记录。"}
            </p>
          </form>
        )}
      </section>
      <div className="row-between">
        <Btn
          kind="secondary"
          disabled={step === 0}
          onClick={() =>
            change((p) => {
              p.step = step - 1;
            })
          }
        >
          上一步
        </Btn>
        {/* Reusing the clicked button as a submitter can save the batch on that same click. */}
        {step < steps.length - 1 ? (
          <Btn
            key="next"
            type="button"
            onClick={() =>
              change((p) => {
                p.step = step + 1;
              })
            }
          >
            下一步
            <ArrowRight size={18} />
          </Btn>
        ) : (
          <Btn key="finish" type="submit" form="cooked-weight" disabled={!validWeight}>
            完成制作，先保存
            <Check size={18} />
          </Btn>
        )}
      </div>
      <p className="muted">
        计时只是辅助工具，不代表食物已熟。完成制作不会计入摄入；保存后再选择何时、吃了多少。
      </p>
    </div>
  );
}
