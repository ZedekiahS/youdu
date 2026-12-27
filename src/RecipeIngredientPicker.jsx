import React, { useEffect, useRef, useState } from "react";
import { loadFood } from "./catalog";
import { findLabelFood } from "./label-food.js";
import { amountUnit } from "./nutrition-core.js";
import { FoodLibrary } from "./FoodLibrary";
import { Btn } from "./ui";

export function RecipeIngredientPicker({ state, current, ingredients, onPick, onClose, open }) {
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(null);
  const [amount, setAmount] = useState(current?.grams ?? "");
  const unit = amountUnit(selected || current);
  const valid = Number(amount) >= 0.1 && Number(amount) <= 5000;
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const active = useRef(false);
  const amountField = useRef(null);
  useEffect(() => {
    if (selected) amountField.current?.scrollIntoView({ block: "center" });
  }, [selected]);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  async function select(id) {
    if (busy || selected) return;
    const label = findLabelFood(state, id);
    const existing = ingredients.find((i) => i.foodId === id);
    const replacingOldLabel =
      current?.id === id && label && existing?.snapshot?.revision !== label.revision;
    if (existing && !replacingOldLabel) {
      setError("这项食材已在用料中，可以直接调整用量。");
      return;
    }
    setError("");
    setBusy(true);
    try {
      const food = label || (await loadFood(id));
      if (!active.current) return;
      // A previous amount is meaningful only in the same unit.
      if (amountUnit(food) !== unit || !valid) {
        if (amountUnit(food) !== unit) setAmount("");
        setSelected(food);
      } else onPick(food, Number(amount));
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
        <button type="button" className="text-link" onClick={onClose}>
          取消
        </button>
      </div>
      {selected ? (
        <div className="row-between">
          <strong>{selected.name}</strong>
          <button
            type="button"
            className="text-link"
            onClick={() => {
              setAmount(current?.grams ?? "");
              setSelected(null);
            }}
          >
            重新选择
          </button>
        </div>
      ) : (
        <p className="muted">也可以先选食材，再按标签单位填写用量。</p>
      )}
      <label className="recipe-amount">
        这锅用多少{unit}
        <input
          ref={amountField}
          type="number"
          inputMode="decimal"
          min="0.1"
          max="5000"
          step="any"
          disabled={busy}
          value={amount}
          onChange={(e) => {
            setAmount(e.target.value);
            setError("");
          }}
        />
      </label>
      {amount !== "" && !valid && <p role="alert">请填 0.1 至 5000 {unit}。</p>}
      {error && <p role="alert">{error}</p>}
      {busy && <p role="status">正在读取食材…</p>}
      {selected ? (
        <Btn type="button" disabled={!valid} onClick={() => onPick(selected, Number(amount))}>
          {current ? "确认替换" : "确认添加"}
        </Btn>
      ) : (
        <FoodLibrary
          state={state}
          query={query}
          setQuery={setQuery}
          onSelect={select}
          onCreate={() =>
            open("labelFood", {
              name: query.trim(),
              onSaved: (food) => {
                if (amountUnit(food) !== unit) setAmount("");
                setSelected(food);
                setError("");
              },
            })
          }
        />
      )}
    </section>
  );
}
