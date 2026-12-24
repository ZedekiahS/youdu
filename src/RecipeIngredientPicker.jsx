import React, { useEffect, useRef, useState } from "react";
import { loadFood } from "./catalog";
import { findLabelFood } from "./label-food.js";
import { FoodLibrary } from "./FoodLibrary";

export function RecipeIngredientPicker({ state, current, ingredients, onPick, onClose }) {
  const [query, setQuery] = useState("");
  const [grams, setGrams] = useState(current?.grams ?? "");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const active = useRef(false);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  async function select(id) {
    if (busy) return;
    if (!(Number(grams) >= 0.1 && Number(grams) <= 5000)) {
      setError("先填写这锅使用的克数（0.1 至 5000 克）。");
      return;
    }
    if (ingredients.some((i) => i.foodId === id)) {
      setError("这项食材已在用料中，可以直接调整克数。");
      return;
    }
    setError("");
    setBusy(true);
    try {
      const food = findLabelFood(state, id) || (await loadFood(id));
      if (food.basisUnit === "ml")
        throw Error("这项标签按毫升标示，不能直接按克加入。请换一项按克标示的食材。");
      if (active.current) onPick(food, Number(grams));
    } catch (e) {
      if (active.current) setError(e.message);
    } finally {
      if (active.current) setBusy(false);
    }
  }
  return (
    <section className="recipe-picker" aria-label={current ? "替换食材" : "添加食材"}>
      <div className="row-between">
        <h3>{current ? "替换" + current.name : "添加食材"}</h3>
        <button className="text-link" onClick={onClose}>
          取消
        </button>
      </div>
      <label className="recipe-amount">
        这锅用多少克
        <input
          type="number"
          min="0.1"
          max="5000"
          step="0.1"
          value={grams}
          onChange={(e) => {
            setGrams(e.target.value);
            setError("");
          }}
        />
      </label>
      {error && <p role="alert">{error}</p>}
      {busy && <p role="status">正在读取食材…</p>}
      <FoodLibrary state={state} query={query} setQuery={setQuery} onSelect={select} />
    </section>
  );
}
