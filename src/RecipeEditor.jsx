import React, { useState } from "react";
import { ArrowLeft, Plus, X } from "@phosphor-icons/react";
import { recipeById, snapshotItems, totals, uid } from "./model";
import { amountUnit, perServing, nutrientReading } from "./nutrition-core.js";
import { recipeAmounts, resetPreparationChecks } from "./preparation-state.js";
import { RecipeIngredientPicker } from "./RecipeIngredientPicker";
import { GramInput } from "./GramInput";
import { Btn, Section, Nutri } from "./ui";

export function RecipeEditor({ state, recipe, go, update, notify }) {
  const [name, setName] = useState(recipe?.name || "");
  const [servings, setServings] = useState(recipe?.servings || 1);
  const [ingredients, setIngredients] = useState(() => (recipe ? recipeAmounts(recipe) : []));
  const [method, setMethod] = useState(recipe?.steps.join("\n") || "");
  const [picking, setPicking] = useState(false);
  const steps = method
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean);
  const whole = totals(ingredients);
  function save() {
    const id = recipe?.id || "own-" + uid();
    const saved = update((s) => {
      s.customRecipes[id] = {
        ...recipe,
        id,
        name: name.trim(),
        type: "自创菜谱",
        servings,
        steps,
        ingredients: snapshotItems(ingredients),
      };
      resetPreparationChecks(s, id, recipeById);
    });
    if (saved) {
      notify(recipe ? "已更新菜谱，之前的制作和饮食记录保持不变" : "已保存到我的配方");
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
        <h1>{recipe ? "编辑菜谱" : "新建菜谱"}</h1>
      </div>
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
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <label>
              分成几份
              <select value={servings} onChange={(e) => setServings(Number(e.target.value))}>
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
              onChange={(e) => setMethod(e.target.value)}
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
            {recipe ? "保存修改" : "保存菜谱"}
          </Btn>
        </Section>
      </div>
    </>
  );
}
