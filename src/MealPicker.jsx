import React, { useState } from "react";
import { FoodLibrary } from "./FoodLibrary";
import { matchesWords } from "./catalog-core.js";
import { personalMenu } from "./meal-sentence.js";
import { recipeById, recipes } from "./model";
import { remainingGrams, remainingServings } from "./workflows.js";
import { fmt } from "./ui";

// The review stays in the browser. Nothing chosen here enters a model request.
export function MealPicker({ state, name, onPick }) {
  const [tab, setTab] = useState("食品库");
  const [query, setQuery] = useState("");
  const choices =
    tab === "标准菜谱"
      ? recipes.map((r) => ({ id: "recipe:" + r.id, name: r.name, label: r.name + "（标准配方）" }))
      : tab === "食品库"
        ? []
        : [...personalMenu(state, recipeById)]
            .filter(([, entry]) =>
              tab === "我的配方" ? entry.recipe : tab === "我的食品" ? entry.food : entry.batch,
            )
            .map(([id, { name, label, food, batch }]) => ({
              id,
              name,
              label,
              brand: food?.brand,
              batch,
            }));
  const results = choices.filter((c) =>
    matchesWords([c.name, c.brand].filter(Boolean).join(" "), query),
  );
  return (
    <>
      <p className="muted">{name ? "替换「" + name + "」" : "补充漏掉的食品"}，只在本机核对。</p>
      <div className="chips" role="group" aria-label="查找范围">
        {["食品库", "我的配方", "我的食品", "已做好的菜", "标准菜谱"].map((t) => (
          <button
            key={t}
            type="button"
            className={t === tab ? "selected" : ""}
            aria-pressed={t === tab}
            onClick={() => {
              setTab(t);
              setQuery("");
            }}
          >
            {t}
          </button>
        ))}
      </div>
      {tab === "食品库" ? (
        <FoodLibrary
          state={state}
          query={query}
          setQuery={setQuery}
          onSelect={(id, food) =>
            onPick({
              id,
              name: food.name,
              label: food.name + "（" + (food.sourceLabel || food.category) + "）",
            })
          }
        />
      ) : (
        <div className="form">
          <label>
            搜索{tab}
            <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} />
          </label>
          {results.map(({ id, name, label, batch }) => {
            const left = batch
              ? batch.cookedGrams
                ? remainingGrams(state, batch.id)
                : remainingServings(state, batch.id)
              : null;
            return (
              <button
                key={id}
                className="source-row"
                disabled={left === 0}
                onClick={() => onPick({ id, name, label })}
              >
                <strong>{label}</strong>
                {batch && (
                  <span>
                    {left ? "剩余 " + fmt(left, 3) + (batch.cookedGrams ? " 克" : " 份") : "已分完"}
                  </span>
                )}
              </button>
            );
          })}
          {!results.length && <p className="muted">没有找到匹配的记录。</p>}
        </div>
      )}
    </>
  );
}
