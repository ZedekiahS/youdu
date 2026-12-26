import React, { useState } from "react";
import { ArrowLeft, Plus, X } from "@phosphor-icons/react";
import { recipeById, snapshotItems, totals, uid } from "./model";
import { amountUnit, perServing, nutrientReading } from "./nutrition-core.js";
import { recipeAmounts, resetPreparationChecks } from "./preparation-state.js";
import { RecipeIngredientPicker } from "./RecipeIngredientPicker";
import { GramInput } from "./GramInput";
import { Btn, Section, Nutri, Note } from "./ui";

export function RecipeComparison({ before, after }) {
  if (!before || !after) return null;
  const rows = [
    ["kcal", "热量"],
    ["protein", "蛋白质"],
    ["sodium", "钠"],
  ].map(([key, label]) => ({
    key,
    label,
    a: nutrientReading(before, key),
    b: nutrientReading(after, key),
  }));
  if (rows.every(({ a, b }) => a.text === b.text)) return null;
  return (
    <div className="recipe-compare">
      <strong>每份对比 · 修改前 → 现在</strong>
      {rows.map(({ key, label, a, b }) => (
        <div className="row-between" key={key}>
          <span>{label}</span>
          <span>
            {a.amount == null && b.amount == null
              ? "均未提供"
              : a.amount == null
                ? "缺失 → " + b.text + " " + b.unit
                : b.amount == null
                  ? a.text + " " + a.unit + " → 缺失"
                  : a.text + " → " + b.text + " " + b.unit}
          </span>
        </div>
      ))}
    </div>
  );
}

export function RecipeEditor({ state, recipe, copy, go, update, notify, open }) {
  const key = recipe ? recipe.id + (copy ? "/copy" : "/edit") : "new";
  const base = recipe && (state.recipeDrafts?.[recipe.id] || recipe);
  const original = recipe ? recipeAmounts(recipe, base) : [];
  const version =
    recipe &&
    JSON.stringify([
      recipe.name,
      base.servings,
      recipe.steps,
      original.map((i) => [i.foodId, i.grams, i.snapshot?.revision]),
    ]);
  const stored = state.recipeEdits?.[key];
  const stale = stored && recipe && !copy && (stored.version !== version || recipe.archived);
  const draft = stored || {
    name: copy ? recipe.name.slice(0, 55) + "（副本）" : recipe?.name || "",
    servings: base?.servings || 1,
    ingredients: snapshotItems(original),
    method: recipe?.steps.join("\n") || "",
    version,
  };
  const { name, servings, ingredients, method } = draft;
  const change = (patch) =>
    update((s) => {
      s.recipeEdits ||= {};
      s.recipeEdits[key] = { ...draft, ...patch };
    });
  const setIngredients = (value) =>
    change({ ingredients: typeof value === "function" ? value(ingredients) : value });
  const [picking, setPicking] = useState(false);
  const [discarding, setDiscarding] = useState(false);
  const steps = method
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean);
  const whole = totals(ingredients);
  function save() {
    const edit = recipe && !copy && !stale;
    const id = edit ? recipe.id : "own-" + uid();
    const saved = update((s) => {
      s.customRecipes[id] = {
        ...(edit ? recipe : {}),
        id,
        name: name.trim(),
        type: "自创菜谱",
        servings,
        steps,
        ingredients: snapshotItems(ingredients),
      };
      resetPreparationChecks(s, id, recipeById);
      if (s.recipeEdits) delete s.recipeEdits[key];
    });
    if (saved) {
      notify(edit ? "已更新菜谱，之前的制作和饮食记录保持不变" : "已保存到我的配方");
      go("recipe/" + id, undefined, true);
    }
  }
  return (
    <>
      <button
        className="back-link"
        onClick={() => go(recipe ? "recipe/" + recipe.id : "food/recipes")}
      >
        <ArrowLeft /> {recipe ? "返回菜谱" : "菜谱灵感"}
      </button>
      <div className="page-heading">
        <h1>{copy ? "复制为新菜谱" : recipe ? "编辑菜谱" : "新建菜谱"}</h1>
      </div>
      {stale && <Note tone="warning">原菜谱已更新。继续保存会生成新菜谱，避免覆盖修改。</Note>}
      {stored && (
        <div className="row-between">
          <span className="muted">
            {discarding ? "放弃这份未完成的草稿？" : "草稿已保存在本机"}
          </span>
          {discarding && (
            <button className="text-link" onClick={() => setDiscarding(false)}>
              继续编辑
            </button>
          )}
          <button
            className="text-link"
            onClick={() => {
              if (!discarding) return setDiscarding(true);
              if (
                update((s) => {
                  delete s.recipeEdits[key];
                })
              )
                go(recipe ? "recipe/" + recipe.id : "food/recipes", undefined, true);
            }}
          >
            {discarding ? "确认放弃" : "放弃草稿"}
          </button>
        </div>
      )}
      <div className="detail-columns recipe-editor">
        <Section title="整道菜的用料">
          <div className="form recipe-fields">
            <label>
              菜谱名称
              <input
                placeholder="例如：小米南瓜粥"
                maxLength={60}
                required
                value={name}
                onChange={(e) => change({ name: e.target.value })}
              />
            </label>
            <label>
              分成几份
              <select
                value={servings}
                onChange={(e) => change({ servings: Number(e.target.value) })}
              >
                {Array.from({ length: 12 }, (_, i) => (
                  <option key={i} value={i + 1}>
                    {i + 1} 份
                  </option>
                ))}
              </select>
            </label>
          </div>
          <p className="muted">
            按称量时的生熟状态选食材，记得加上油和调味料。这里改份数只影响每份营养。
          </p>
          {ingredients.map((item, index) => {
            const food = item.snapshot;
            const unit = amountUnit(food);
            return (
              <div key={item.foodId} className="ingredient-row">
                <div className="ingredient-name">
                  {food.name}
                  <small>
                    {food.sourceLabel || food.source} ·{" "}
                    {nutrientReading(totals([item]), "kcal").text} 千卡
                  </small>
                </div>
                <label className="gram-input">
                  <GramInput
                    aria-label={food.name + "用量"}
                    value={Number(item.grams.toFixed(4))}
                    unit={unit}
                    min={Math.min(0.1, item.grams)}
                    max={Math.max(5000, item.grams)}
                    onValue={(grams) =>
                      setIngredients((list) =>
                        list.map((i, n) => (n === index ? { ...i, grams } : i)),
                      )
                    }
                  />
                  {unit}
                </label>
                <button
                  className="icon-btn"
                  aria-label={"去掉" + food.name}
                  onClick={() =>
                    setIngredients(ingredients.filter((i) => i.foodId !== item.foodId))
                  }
                >
                  <X size={17} />
                </button>
              </div>
            );
          })}
          {picking ? (
            <RecipeIngredientPicker
              state={state}
              open={open}
              ingredients={ingredients}
              onClose={() => setPicking(false)}
              onPick={(food, grams) => {
                setIngredients((list) => [...list, { foodId: food.id, grams, snapshot: food }]);
                setPicking(false);
              }}
            />
          ) : (
            <Btn kind="secondary" onClick={() => setPicking(true)}>
              <Plus size={18} />
              添加食材
            </Btn>
          )}
          <label className="form">
            做法（可选，每行一步）
            <textarea
              rows={3}
              maxLength={3000}
              value={method}
              onChange={(e) => change({ method: e.target.value })}
              placeholder="例如：鸡蛋打散，倒入燕麦饮搅匀。"
            />
          </label>
          {steps.length > 30 && (
            <p className="error" role="alert">
              做法最多 30 步，请合并部分步骤。
            </p>
          )}
        </Section>
        <Section title="每份营养估算">
          {ingredients.length ? (
            <>
              <Nutri value={perServing(whole, servings)} detailed />
              {recipe && (
                <RecipeComparison
                  before={perServing(totals(original), base.servings)}
                  after={perServing(whole, servings)}
                />
              )}
              <p className="recipe-subtotal" aria-live="polite">
                整道菜 {nutrientReading(whole, "kcal").text} 千卡 · {servings} 份
              </p>
              <p className="muted">做好后可以填写整锅实际熟重，按吃掉的克数记录。</p>
            </>
          ) : (
            <p className="muted">添加食材后，热量和营养会随用量更新。</p>
          )}
          <Btn
            disabled={picking || !name.trim() || !ingredients.length || steps.length > 30}
            onClick={save}
          >
            {stale ? "另存为新菜谱" : recipe && !copy ? "保存修改" : "保存菜谱"}
          </Btn>
        </Section>
      </div>
    </>
  );
}
