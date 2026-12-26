import React, { useState, useEffect, useRef } from "react";
import { CaretLeft, CaretRight, MagnifyingGlass, Plus, X } from "@phosphor-icons/react";
import { useCatalog } from "./catalog";
import { matchesWords, searchCatalog } from "./catalog-core.js";
import { MY_FOODS, labelFoodEntries } from "./label-food.js";
import { Btn, Empty, Note, fmt } from "./ui";
const pageSize = 20;
export function FoodLibrary({
  state,
  query,
  setQuery,
  fallback,
  onSelect,
  onCreate,
  recipes = [],
}) {
  const { data, error, retry } = useCatalog(),
    [category, setCategory] = useState("全部"),
    [energy, setEnergy] = useState("all"),
    [source, setSource] = useState("全部"),
    [page, setPage] = useState(1),
    top = useRef(null);
  useEffect(() => setPage(1), [query, category, energy, source]);
  // The person's own foods are stored on this device, so they stay searchable
  // while the public library is loading or cannot be read (for example offline).
  const publicFoods = data?.entries || [],
    loading = !data && !error;
  const mine = labelFoodEntries(state.customFoods),
    entries = [...mine, ...publicFoods],
    result = searchCatalog(entries, query, category, energy, source),
    pages = Math.max(1, Math.ceil(result.length / pageSize)),
    current = Math.min(page, pages);
  // Wait for the food ranking before offering recipes. Otherwise a tap on
  // the first result for 鸡蛋 can open a dish just as the food index arrives.
  const dishes =
    !loading && query.trim() && category === "全部" && energy === "all" && source === "全部"
      ? recipes.filter((r) => matchesWords(r.name, query))
      : [];
  // “鸡蛋” asks for the food itself; “番茄炒蛋” asks for the dish.
  const plainFood = result[0]?.common;
  const dishRows = dishes.length > 0 && (
    <div className="food-list" aria-label="菜谱">
      {dishes.map((r) => (
        <a className="food-row" key={r.id} href={"#/recipe/" + r.id}>
          <span className="food-identity">
            <strong>{r.name}</strong>
            <small className="muted">
              来源：{r.type === "自创菜谱" ? r.type : "有度菜谱"}，按用料计算
            </small>
          </span>
          <span className="food-kcal">
            <small>按份记录</small>
          </span>
        </a>
      ))}
    </div>
  );
  const changePage = (n) => {
    setPage(n);
    top.current?.focus({ preventScroll: true });
    top.current?.scrollIntoView({ block: "start", behavior: "instant" });
  };
  const numbers = [...new Set([1, current - 1, current, current + 1, pages])]
    .filter((n) => n > 0 && n <= pages)
    .sort((a, b) => a - b);
  return (
    <div ref={top} className="food-browser" tabIndex={-1} aria-label="食品列表">
      <section className="panel food-search-panel" aria-label="查找食品">
        <div className="search-field food-search">
          <MagnifyingGlass size={21} aria-hidden="true" />
          <input
            name="food-search"
            type="search"
            autoComplete="off"
            aria-label="搜索食品"
            placeholder="搜索食品"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {query && (
            <button className="icon-btn" aria-label="清除搜索" onClick={() => setQuery("")}>
              <X size={17} />
            </button>
          )}
        </div>
        <div className="food-filters" role="group" aria-label="筛选食品">
          <label>
            分类
            <select
              aria-label="食品分类"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
            >
              <option value="全部">全部分类</option>
              <option>{MY_FOODS}</option>
              {[...new Set(publicFoods.map((f) => f.category))].map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </label>
          <label>
            热量（每 100 克或毫升）
            <select
              aria-label="热量范围"
              value={energy}
              onChange={(e) => setEnergy(e.target.value)}
            >
              <option value="all">不限热量</option>
              <option value="0-100">0–100 千卡</option>
              <option value="100-300">大于 100–300 千卡</option>
              <option value="300+">大于 300 千卡</option>
            </select>
          </label>
          <label>
            来源
            <select
              aria-label="数据来源"
              value={source}
              onChange={(e) => setSource(e.target.value)}
            >
              <option value="全部">全部来源</option>
              {[...new Set(entries.map((f) => f.sourceLabel))].map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </label>
          {(category !== "全部" || energy !== "all" || source !== "全部") && (
            <button
              className="text-link filter-reset"
              onClick={() => {
                setCategory("全部");
                setEnergy("all");
                setSource("全部");
              }}
            >
              重置筛选
            </button>
          )}
          {onCreate && (
            <button className="text-link filter-reset" onClick={onCreate}>
              <Plus size={17} aria-hidden="true" />
              照标签录入
            </button>
          )}
        </div>
        {loading && <p role="status">正在读取公共食品库…</p>}
        {error && (
          <Note tone="warning">
            {error}。现在只能查到你自己录入的食品。{" "}
            <button type="button" className="text-link" onClick={retry}>
              重新读取资料库
            </button>
          </Note>
        )}
        {data?.incomplete && (
          <Note tone="warning">
            有一部分食品还没存到这台设备上，联网后再读取就能看到。{" "}
            <button type="button" className="text-link" onClick={retry}>
              重新读取资料库
            </button>
          </Note>
        )}
        <div className="food-results-bar">
          <span role="status">
            {!loading &&
              (query.trim() || category !== "全部" || energy !== "all" || source !== "全部") && (
                <>
                  找到 {fmt(result.length + dishes.length)} 项{result.length > 0 && " · "}
                </>
              )}
            {result.length > 0 && `第 ${current} / ${pages} 页`}
          </span>
          {pages > 1 && (
            <div className="food-page-short">
              <button
                aria-label="上一页"
                disabled={current === 1}
                onClick={() => changePage(current - 1)}
              >
                <CaretLeft size={18} aria-hidden="true" />
              </button>
              <button
                aria-label="下一页"
                disabled={current === pages}
                onClick={() => changePage(current + 1)}
              >
                <CaretRight size={18} aria-hidden="true" />
              </button>
            </div>
          )}
        </div>
        {!plainFood && dishRows}
        <div className="food-list">
          {result.slice((current - 1) * pageSize, current * pageSize).map((f) => (
            <FoodRow className="food-row" key={f.id} food={f} onSelect={onSelect}>
              <span className="food-identity">
                <strong>{f.name}</strong>
                {f.stateSummary && <small>{f.stateSummary}</small>}
                {f.sourceLabel && <small className="muted">来源：{f.sourceLabel}</small>}
                {f.needsReview && (
                  <small className="muted">{f.identityWarning ? "品种待核对" : "名称待核对"}</small>
                )}
              </span>
              <span className="food-kcal">
                {fmt(f.kcal)}
                <small>千卡 / 100 {f.unit === "ml" ? "毫升" : "克"}</small>
              </span>
            </FoodRow>
          ))}
        </div>
        {plainFood && dishRows}
        {!result.length && !dishes.length && !loading && (
          <>
            {!mine.length && (category === MY_FOODS || error) ? (
              <Empty
                title="还没有自己录入的食品"
                text="照包装上的营养标签填一次，以后就能直接搜到。"
              />
            ) : (
              <Empty
                title="没有找到符合条件的食品"
                text={
                  onSelect
                    ? "试试食材名称或调整筛选。"
                    : "包装食品可以照标签录入，也可以先手动记录。"
                }
              />
            )}
            {onCreate && <Btn onClick={onCreate}>照标签录入</Btn>}
            <div className="manual-record">{fallback}</div>
          </>
        )}
        {pages > 1 && (
          <nav className="food-pagination" aria-label="食品分页">
            <button
              aria-label="上一页"
              disabled={current === 1}
              onClick={() => changePage(current - 1)}
            >
              <CaretLeft size={18} aria-hidden="true" />
            </button>
            <div className="food-page-numbers">
              {numbers.map((n, i) => (
                <React.Fragment key={n}>
                  {i > 0 && n - numbers[i - 1] > 1 && <span aria-hidden="true">…</span>}
                  <button
                    aria-label={`第 ${n} 页`}
                    aria-current={current === n ? "page" : undefined}
                    onClick={() => changePage(n)}
                  >
                    {n}
                  </button>
                </React.Fragment>
              ))}
            </div>
            <label className="food-page-picker">
              页码
              <select
                aria-label="跳转页码"
                value={current}
                onChange={(e) => changePage(Number(e.target.value))}
              >
                {Array.from({ length: pages }, (_, i) => (
                  <option key={i + 1} value={i + 1}>
                    {i + 1} / {pages}
                  </option>
                ))}
              </select>
            </label>
            <button
              aria-label="下一页"
              disabled={current === pages}
              onClick={() => changePage(current + 1)}
            >
              <CaretRight size={18} aria-hidden="true" />
            </button>
          </nav>
        )}
      </section>
    </div>
  );
}
function FoodRow({ food, onSelect, children, className }) {
  return onSelect ? (
    <button type="button" className={className} onClick={() => onSelect(food.id, food)}>
      {children}
    </button>
  ) : (
    <a
      className={className}
      href={`#/food-detail/${food.id}${food.revision ? "/revision/" + food.revision : ""}`}
    >
      {children}
    </a>
  );
}
