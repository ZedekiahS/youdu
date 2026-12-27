import { PendingNotice } from "./PendingFood";
import { UndoCorrection } from "./RecordRecovery";
import React from "react";
import { foodById, totals, TODAY, dateOffset, uid } from "./model";
import {
  recentMeals,
  copySource,
  copyMealSlot,
  copiedMealTitle,
  dayBefore,
  reviewLabels,
} from "./quick-log.js";
import { gramsForServings } from "./workflows";
import {
  amountUnit,
  contributions,
  nutrientLabels,
  nutrientReading,
  revisionOf,
} from "./nutrition-core.js";
import { Btn, Section, Empty, Note, Nutri, fmt } from "./ui";
const displayAmount = (grams) => (grams > 0 && grams < 0.001 ? "< 0.001" : fmt(grams, 3));
function SaveCombo({ state, meal, update, notify }) {
  const linked = (state.combos || []).filter((c) => c.originMealId === meal.id);
  const save = (title, existingId) => {
    if (
      update((s) => {
        s.combos ||= [];
        const items = structuredClone(meal.items);
        if (existingId) {
          const combo = s.combos.find((c) => c.id === existingId && c.originMealId === meal.id);
          if (!combo) throw Error("组合已移除，请重新保存");
          combo.items = items;
        } else {
          if (!title) throw Error("请输入组合名称");
          s.combos.push({ id: uid(), originMealId: meal.id, title, items });
        }
      })
    )
      notify(existingId ? "已更新常吃组合" : "已保存为常吃组合");
  };
  if (!linked.length)
    return (
      <Btn kind="secondary" onClick={() => save(meal.title)}>
        保存为常吃组合
      </Btn>
    );
  return (
    <details className="panel">
      <summary>常吃组合 · 更新或另存</summary>
      <p className="muted">更新会用这一餐的食品和份量替换原组合，已有饮食记录不变。</p>
      {linked.map((c) => (
        <div className="workflow-actions" key={c.id}>
          <span>
            {c.title} · {fmt(totals(c.items).kcal)} 千卡
          </span>
          <Btn kind="secondary" onClick={() => save(c.title, c.id)}>
            更新原组合
          </Btn>
        </div>
      ))}
      <form
        className="form"
        key={linked.length}
        onSubmit={(event) => {
          event.preventDefault();
          save(new FormData(event.currentTarget).get("title").trim());
        }}
      >
        <label>
          新组合名称
          <input
            name="title"
            defaultValue={meal.title + "（" + (linked.length + 1) + "）"}
            required
          />
        </label>
        <Btn>另存为新组合</Btn>
      </form>
    </details>
  );
}
export function MealPage({ state, route, go, open, update, notify }) {
  const meal = state.meals.find((m) => m.id === route[1]);
  if (!meal) return <Empty title="当前档案没有这条饮食记录" />;
  const batch = meal.batchId && state.batches.find((b) => b.id === meal.batchId);
  return (
    <>
      <button className="back-link" onClick={() => go("food/diary/" + meal.date)}>
        返回当日日记
      </button>
      <div className="page-heading">
        <div>
          <h1>{meal.title}</h1>
          <p>
            {meal.date} · {meal.meal} · {meal.quantityMethod || "旧记录未注明称量方式"}
          </p>
        </div>
        <Btn onClick={() => open("editMeal", { entry: meal })}>更正份量或餐次</Btn>
      </div>
      <>
        {meal.pendingOriginal && (
          <Note>
            原始待核对记录：{meal.pendingOriginal.title} · {meal.pendingOriginal.amountText}。
            {meal.pendingOriginal.note} · 经用户确认对应食品及份量后计入。
          </Note>
        )}
      </>
      <UndoCorrection kind="meals" record={meal} update={update} notify={notify} />
      <Section title="这一餐的计算结果" sub="食品数值 × 实际份量 ÷ 100；采用保存时的版本">
        {batch?.cookedGrams && (
          <p>
            整锅熟重 {batch.cookedGrams} 克 · 这次吃了{" "}
            {displayAmount(gramsForServings(batch, meal.batchPortions))} 克
          </p>
        )}
        <Nutri value={totals(meal.items)} detailed />
      </Section>
      <Section title="每项食品的贡献与依据">
        {meal.items.some((i) => i.grams === 0) && (
          <Note>旧版将少量食材四舍五入为 0 克。实际份量无法还原，营养合计沿用原记录。</Note>
        )}
        {meal.items.map((i, index) => (
          <button
            className="source-row"
            key={index}
            onClick={() => go(`food-detail/${i.foodId}/record/${meal.id}/item/${index}`)}
          >
            <div>
              <strong>{i.snapshot?.name || foodById[i.foodId]?.name}</strong>
              <p>
                {displayAmount(i.grams)} {amountUnit(i.snapshot)} · {i.snapshot?.state}
                <br />
                版本 {revisionOf(i.snapshot)} · {fmt(totals([i]).kcal)} 千卡
              </p>
            </div>
            <span>查看依据 →</span>
          </button>
        ))}
      </Section>
      <SaveCombo state={state} meal={meal} update={update} notify={notify} />
      <Note>食品库以后更新不会静默改写这条记录。更正只作用于这次摄入，汇总立即重算。</Note>
    </>
  );
}
export function NutrientTrace({ state, route, go }) {
  const key = route[1] in nutrientLabels ? route[1] : "kcal",
    from = route[2] || dateOffset(-6),
    to = route[3] || TODAY,
    progress = from === dateOffset(-13, to) ? "progress/14" : "progress";
  const meals = state.meals.filter((m) => m.date >= from && m.date <= to),
    rows = contributions(meals, key, foodById),
    { amount, text, unit } = nutrientReading(totals(meals.flatMap((m) => m.items)), key);
  return (
    <>
      <button className="back-link" onClick={() => go(progress)}>
        返回复盘
      </button>
      <h1>{nutrientLabels[key]}：从总量回到原始记录</h1>
      <p>
        {from} — {to} · {state.profile.name}
      </p>
      <PendingNotice state={state} from={from} to={to} />
      <Section
        title={
          rows.length
            ? `已记录合计：${text}${amount == null ? "" : " " + unit}`
            : "暂无已核对的营养数据"
        }
        sub="缺失字段不按零补齐；此处不是全天摄入或目标建议"
      >
        {!rows.length && (
          <Empty
            title="这段时间还没有可追溯的营养明细"
            text="确认食品和数量后，可以在这里核对营养来源。"
          />
        )}
        {rows.map((r, i) => (
          <button className="source-row" key={i} onClick={() => go("meal/" + r.mealId)}>
            <div>
              <strong>
                {r.date} · {r.meal} · {r.snapshot.name}
              </strong>
              <p>
                {displayAmount(r.grams)} {amountUnit(r.snapshot)} × 每100{amountUnit(r.snapshot)}{" "}
                {fmt(r.snapshot.nutrients[key], 2)} {unit} ÷ 100
                <br />
                {r.revision}
              </p>
            </div>
            <strong>{r.value == null ? "缺失" : `${fmt(r.value, 2)} ${unit}`} →</strong>
          </button>
        ))}
      </Section>
    </>
  );
}
export function checkLabels(state, open, items, proceed, recipeAction) {
  const { changes, latest } = reviewLabels(state, items);
  if (!changes.length) return proceed(false, items);
  open("reviewLabels", {
    changes,
    recipeAction,
    before: totals(items),
    after: totals(latest),
    onChoose: (useLatest) => proceed(useLatest, useLatest ? latest : items),
  });
}
export function CommonMeals({ state, open, update, notify }) {
  return state.combos?.length ? (
    <Section title="常吃组合">
      {state.combos.map((c) => (
        <div className="row-between" key={c.id}>
          <button
            className="source-row"
            onClick={() =>
              checkLabels(state, open, c.items, (_, items) =>
                open("meal", { name: c.title, items, combination: true }),
              )
            }
          >
            <strong>{c.title}</strong>
            <span>核对份量后记录 →</span>
          </button>
          <button
            className="text-link"
            aria-label={`移除常吃组合${c.title}`}
            onClick={() => {
              if (update((s) => void (s.combos = s.combos.filter((x) => x.id !== c.id))))
                notify("已移除这个常吃组合，已有饮食记录不受影响");
            }}
          >
            移除
          </button>
        </div>
      ))}
    </Section>
  ) : null;
}
// Meals eaten in the last 30 days, one tap to log again after checking the amount.
export function RecentMeals({ state, open, title = "最近吃过" }) {
  const list = recentMeals(
    state.meals.filter((m) => m.date <= TODAY),
    { since: dateOffset(-30) },
  );
  return list.length ? (
    <Section title={title} sub="点一下，核对份量后记录">
      <div className="chips">
        {list.map((m) => (
          <button
            key={m.id}
            onClick={() =>
              checkLabels(state, open, m.items, (_, items) =>
                open("meal", {
                  name: copiedMealTitle(m, items),
                  items,
                  recipeId: m.recipeId,
                  date: state.recordContext?.date,
                  meal: state.recordContext?.meal,
                }),
              )
            }
          >
            {m.title} · {fmt(totals(m.items).kcal)} 千卡
          </button>
        ))}
      </div>
    </Section>
  ) : null;
}
// "Copy Tuesday's lunch" for an empty meal slot.
export function CopyMealSlot({ state, date, slot, update, notify, open }) {
  const source = copySource(state.meals, date, slot);
  if (!source) return null;
  const label = source.date === dayBefore(date) ? "昨天" : source.date.slice(5);
  return (
    <button
      className="text-link"
      onClick={() =>
        checkLabels(
          state,
          open,
          source.meals.flatMap((m) => m.items),
          (useLatest) => {
            let n = 0;
            if (
              update((s) => {
                n = copyMealSlot(s, { from: source.date, to: date, slot, makeId: uid, useLatest });
              })
            )
              notify(`已复制 ${n} 条${label}的${slot}，可点开更正份量或删除`);
          },
        )
      }
    >
      复制 {label} 的{slot}（{source.meals.map((m) => m.title).join("、")}）
    </button>
  );
}
