import React, { useState } from "react";
import { DateInput, RecordContext } from "./DateInput";
import { mealSlotNow } from "./day-clock.js";
import { PortionInput } from "./PortionInput";
import { canSupplementBatch, supplementBatch } from "./preparation-state.js";
import { addMeal, adjustBatch, removeRecord, restoreRecord } from "./record-history.js";
import { batchMeal } from "./meal-sentence.js";
import { ArrowLeft, ArrowRight, Plus } from "@phosphor-icons/react";
import { foodById, totals, TODAY, uid, makeMeal } from "./model";
import { batchBalance, batchEntries, gramsForServings } from "./workflows";
import { amountUnit, perServing } from "./nutrition-core.js";
import { Btn, Section, Help, Empty, Note, Nutri, fmt } from "./ui";

function portionText(batch, count) {
  if (!batch.cookedGrams) return fmt(count, 12) + " 份";
  const grams = gramsForServings(batch, count);
  return grams > 0 && grams < 0.001 ? "不足 0.001 克" : fmt(grams, 3) + " 克";
}

function BatchSelection({ rows, state, update, go, notify, cancel }) {
  const [chosen, setChosen] = useState({});
  const [date, setDate] = useState(state.recordContext?.date || TODAY);
  const selected = rows.filter(({ b }) => Object.hasOwn(chosen, b.id));
  const valid =
    selected.length > 0 &&
    selected.every(
      ({ b, left }) =>
        date >= b.date &&
        date <= TODAY &&
        Number(chosen[b.id]) > 0 &&
        Number(chosen[b.id]) <= (gramsForServings(b, left) ?? left),
    );
  const entries = valid
    ? selected.map(({ b }) => ({ b, portion: batchMeal(b, Number(chosen[b.id])) }))
    : [];
  function submit(e) {
    e.preventDefault();
    if (!valid) return;
    const meal = new FormData(e.currentTarget).get("meal");
    if (
      update((s) => {
        for (const { b, portion } of entries) {
          if (!s.batches.some((x) => x.id === b.id)) throw Error("制作记录已变，请重新选择");
          addMeal(s, {
            ...portion,
            ...makeMeal(b.title, portion.items, meal, date),
            quantityMethod: b.cookedGrams ? "按本次制作熟重分配" : "按本次制作等分估计",
          });
        }
      })
    ) {
      notify(`已将 ${entries.length} 道菜记入${meal}`);
      go("food/diary/" + date);
    }
  }
  return (
    <form className="form" aria-label="一起记录多道菜" onSubmit={submit}>
      <div className="form-grid">
        <label>
          日期
          <DateInput
            defaultValue={date}
            onChange={(e) => setDate(e.target.value)}
            max={TODAY}
            required
          />
        </label>
        <label>
          餐次
          <select name="meal" defaultValue={state.recordContext?.meal || mealSlotNow()}>
            {["早餐", "午餐", "晚餐", "加餐"].map((slot) => (
              <option key={slot}>{slot}</option>
            ))}
          </select>
        </label>
      </div>
      {rows.map(({ b, left }) => (
        <div key={b.id}>
          <label className="check-row">
            <input
              type="checkbox"
              checked={Object.hasOwn(chosen, b.id)}
              disabled={date < b.date && !Object.hasOwn(chosen, b.id)}
              onChange={(e) => {
                const next = { ...chosen };
                if (e.target.checked) next[b.id] = b.cookedGrams ? "" : Math.min(1, left);
                else delete next[b.id];
                setChosen(next);
              }}
            />
            <span>
              {b.title} · {b.date} 制作 · 剩 {portionText(b, left)}
              {date < b.date && "（晚于记录日期）"}
            </span>
          </label>
          {Object.hasOwn(chosen, b.id) && (
            <PortionInput
              batch={b}
              byWeight={!!b.cookedGrams}
              value={chosen[b.id]}
              onChange={(v) => setChosen({ ...chosen, [b.id]: v })}
              available={gramsForServings(b, left) ?? left}
              label="实际吃了几份"
              ariaLabel={b.title + (b.cookedGrams ? "摄入克数" : "摄入份数")}
            />
          )}
        </div>
      ))}
      {valid && <Nutri value={totals(entries.flatMap(({ portion }) => portion.items))} detailed />}
      <div className="workflow-actions">
        <Btn type="button" kind="secondary" onClick={cancel}>
          取消
        </Btn>
        <Btn type="submit" disabled={!valid}>
          确认记录 {selected.length} 道菜
        </Btn>
      </div>
    </form>
  );
}

export function PreparedList({ state, go, update, notify }) {
  const [multiple, setMultiple] = useState(false);
  const rows = state.batches
    .slice()
    .reverse()
    .map((b) => ({ b, left: batchBalance(state, b) }));
  const available = rows.filter(({ left }) => left > 0);
  const review = rows.filter(({ left }) => left < 0);
  const archived = rows.filter(({ left }) => !left);
  function renderRow({ b, left }) {
    const kcal = totals(b.items).kcal;
    return (
      <button className="source-row prepared-row" key={b.id} onClick={() => go("batch/" + b.id)}>
        <div>
          <strong>{b.title}</strong>
          <p>
            {b.date} 制作 · 共 {b.servings} 份 ·{" "}
            {left < 0
              ? "分餐待核对 · 超出 " + portionText(b, -left)
              : left
                ? "尚可记录 " + portionText(b, left)
                : "已分完"}
            {left > 0 && kcal != null && ` · 约 ${fmt((kcal * left) / b.servings)} 千卡`}
          </p>
        </div>
        <ArrowRight size={19} />
      </button>
    );
  }
  return (
    <Section
      title="已做好的菜"
      sub="按记录计算剩余份量和热量，吃过后再记入饮食"
      action={
        available.length > 1 &&
        !state.recordContext?.pendingId &&
        !multiple && (
          <Btn kind="secondary" onClick={() => setMultiple(true)}>
            一起记多道菜
          </Btn>
        )
      }
    >
      {multiple ? (
        <BatchSelection
          rows={available}
          state={state}
          update={update}
          go={go}
          notify={notify}
          cancel={() => setMultiple(false)}
        />
      ) : rows.length ? (
        <>
          {review.map(renderRow)}
          {available.map(renderRow)}
          {!available.length && !review.length && <p className="muted">这几次做的菜都已分完。</p>}
          {archived.length > 0 && (
            <details>
              <summary>已分完的菜（{archived.length}）</summary>
              {archived.map(renderRow)}
            </details>
          )}
        </>
      ) : (
        <Empty
          title="还没有制作记录"
          text="菜谱 → 开始做菜 → 完成制作。可先保存，吃的时候再记。"
          action={<Btn onClick={() => go("food/recipes")}>选择菜谱</Btn>}
        />
      )}
    </Section>
  );
}
function BatchUse({ state, batch, remaining, update, notify }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState("");
  const [byWeight, setByWeight] = useState(!!batch.cookedGrams);
  const records = state.batchAdjustments.filter((m) => m.batchId === batch.id);
  const removed = state.deletedRecords.filter(
    (d) => d.kind === "batchAdjustments" && d.record.batchId === batch.id,
  );
  const available = byWeight ? gramsForServings(batch, remaining) : remaining;
  function submit(e) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    if (
      update((s) =>
        adjustBatch(s, {
          id: uid(),
          batchId: batch.id,
          date: f.get("date"),
          kind: f.get("kind"),
          batchPortions: byWeight
            ? (Number(value) * batch.servings) / batch.cookedGrams
            : Number(value),
        }),
      )
    ) {
      setEditing(false);
      setValue("");
      notify("已扣除剩余份量，未计入饮食");
    }
  }
  return (
    <>
      {remaining > 0 && !editing && (
        <button className="text-link" onClick={() => setEditing(true)}>
          记录送出或丢弃
        </button>
      )}
      {editing && (
        <form className="form" aria-label="记录送出或丢弃" onSubmit={submit}>
          <p>只扣除这次制作的剩余份量，不计入任何人的摄入。已为家人记录的份量无需重复扣除。</p>
          <div className="form-grid">
            <label>
              日期
              <DateInput
                name="date"
                defaultValue={state.recordContext?.date}
                required
                min={batch.date}
                max={TODAY}
              />
            </label>
            <label>
              用途
              <select name="kind">
                <option>送出</option>
                <option>丢弃</option>
              </select>
            </label>
          </div>
          <PortionInput
            batch={batch}
            value={value}
            byWeight={byWeight}
            onUnit={setByWeight}
            available={available}
            onChange={setValue}
            label="扣除份数"
            weightLabel="扣除熟重（克）"
          />
          <div className="workflow-actions">
            <Btn
              type="button"
              kind="secondary"
              onClick={() => {
                setEditing(false);
                setValue("");
              }}
            >
              取消
            </Btn>
            <Btn type="submit" disabled={!(Number(value) > 0 && Number(value) <= available)}>
              确认扣除
            </Btn>
          </div>
        </form>
      )}
      {records.map((r) => (
        <div className="row-between" key={r.id}>
          <span>
            {r.date} · {r.kind} {portionText(batch, r.batchPortions)}
          </span>
          <button
            className="text-link"
            onClick={() => {
              if (update((s) => removeRecord(s, "batchAdjustments", r.id)))
                notify("已撤销，份量已恢复");
            }}
          >
            撤销扣除
          </button>
        </div>
      ))}
      {removed.length > 0 && (
        <details>
          <summary>已撤销的扣除（{removed.length}）</summary>
          {removed.map(({ record: r }) => (
            <div className="row-between" key={r.id}>
              <span>
                {r.date} · {r.kind} {portionText(batch, r.batchPortions)}
              </span>
              <button
                className="text-link"
                onClick={() => {
                  if (update((s) => restoreRecord(s, "batchAdjustments", r.id)))
                    notify("已恢复扣除记录");
                }}
              >
                恢复扣除
              </button>
            </div>
          ))}
        </details>
      )}
    </>
  );
}
export function BatchPage({ state, route, go, open, update, notify }) {
  const batch = state.batches?.find((b) => b.id === route[1]);
  if (!batch)
    return (
      <Empty
        title="未找到这次制作"
        action={<Btn onClick={() => go("food/prepared")}>返回已做好的菜</Btn>}
      />
    );
  const balance = batchBalance(state, batch),
    remaining = Math.max(0, balance),
    entries = batchEntries(state, batch.id);
  const energy = totals(batch.items).kcal;
  const per = perServing(
    totals(batch.items),
    batch.cookedGrams ? batch.cookedGrams / 100 : batch.servings,
  );
  return (
    <>
      <button className="back-link" onClick={() => go("food/prepared")}>
        <ArrowLeft />
        已做好的菜
      </button>
      <RecordContext state={state} />
      <div className="page-heading">
        <div>
          <h1>{batch.title}</h1>
          <p>
            {batch.date} 制作 · 共 {batch.servings} 份 ·{" "}
            {batch.cookedGrams ? "整锅熟重 " + batch.cookedGrams + " 克" : "按配方等分"}
          </p>
        </div>
      </div>
      <div className="detail-columns">
        <Section title="做好了，不急着记录吃了">
          <p className="batch-total">
            {batch.cookedGrams ? fmt(gramsForServings(batch, remaining), 3) : remaining}
            <small> {batch.cookedGrams ? "克" : "份"}尚可记录</small>
          </p>
          {balance < 0 && (
            <Note tone="warning">
              分餐待核对。共分出 {portionText(batch, batch.servings - balance)}，超出{" "}
              {portionText(batch, -balance)}。原记录已保留。
              {batch.reservedPortions > batch.servings
                ? "其他成员的份量已超过整锅，请先在原档案更正后重新备份。"
                : "请在下方更正饮食记录或撤销多扣的份量。"}
              {Object.values(batch.syncHeld || {}).some((n) => n > 0) &&
                "家人的份量请在对应档案中更正后再同步。"}
            </Note>
          )}
          {remaining > 0 && energy != null && (
            <p className="muted">剩余约 {fmt((energy * remaining) / batch.servings)} 千卡</p>
          )}
          <Nutri value={per} detailed />
          <p className="muted">
            {batch.cookedGrams
              ? "每 100 克熟重营养估算 · 每份约 " +
                fmt(batch.cookedGrams / batch.servings, 2) +
                " 克"
              : "每份营养估算"}
          </p>
          <Help title="本次制作如何计算营养">
            {batch.cookedGrams && "假设食材分布均匀，按吃掉的熟重占整锅熟重的比例计算营养。"}
            按这次制作的原料和食品来源估算；之后修改菜谱不会改动这次制作。
          </Help>
          {canSupplementBatch(state, batch) && (
            <details key={batch.date}>
              <summary>补录制作日期和熟重</summary>
              <form
                className="form"
                onSubmit={(event) => {
                  event.preventDefault();
                  const f = new FormData(event.currentTarget);
                  const weight = f.get("cookedGrams");
                  if (
                    update((s) =>
                      supplementBatch(s, batch.id, f.get("date"), weight ? Number(weight) : null),
                    )
                  )
                    notify("已补录，原来的分餐份数和营养不变");
                }}
              >
                <p className="muted">
                  可补填更早的制作日期。请填写整锅出锅时的熟重，已分出的比例不变。熟重保存后无法再修改。
                </p>
                <label>
                  实际制作日期
                  <input
                    type="date"
                    name="date"
                    defaultValue={batch.date}
                    max={batch.date < TODAY ? batch.date : TODAY}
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
                  />
                </label>
                <Btn kind="secondary">保存补录</Btn>
              </form>
            </details>
          )}
          <div className="workflow-actions">
            <Btn
              disabled={!remaining}
              onClick={() =>
                open("meal", {
                  name: batch.title,
                  items: batch.items,
                  recipeId: batch.recipeId,
                  batchId: batch.id,
                  servings: batch.servings,
                })
              }
            >
              <Plus size={18} />
              记录这次吃了多少
            </Btn>
            <Btn kind="secondary" disabled={!remaining} onClick={() => go("family/" + batch.id)}>
              为家人记录
            </Btn>
            <Btn kind="secondary" onClick={() => go("food/prepared")}>
              先留着，以后再记
            </Btn>
          </div>
          <BatchUse
            state={state}
            batch={batch}
            remaining={remaining}
            update={update}
            notify={notify}
          />
          <p className="muted">以上按已有记录计算，请对照实际剩余量。</p>
          {batch.reservedPortions > 0 && (
            <Note>
              备份时其他成员已记录 {portionText(batch, batch.reservedPortions)}
              ，已从可记录份量扣除。恢复后的制作记录独立保存。
            </Note>
          )}
        </Section>
        <Section title="本次使用的原料">
          {batch.items.map((i) => (
            <div className="facts-row" key={i.foodId}>
              <span>
                {(i.snapshot || foodById[i.foodId]).name}
                <small>{(i.snapshot || foodById[i.foodId]).state}</small>
              </span>
              <strong>
                {fmt(i.grams, 2)} {amountUnit(i.snapshot || foodById[i.foodId])}
              </strong>
            </div>
          ))}
          {(!batch.recipeId?.startsWith("own-") || state.customRecipes?.[batch.recipeId]) && (
            <button className="text-link block-link" onClick={() => go("recipe/" + batch.recipeId)}>
              查看原菜谱
              <ArrowRight size={16} />
            </button>
          )}
        </Section>
      </div>
      <Section title="这次制作对应的饮食记录" sub="可以更正日期、餐次和实际份量">
        {entries.length ? (
          entries.map((m) => (
            <button
              className="source-row"
              key={m.profileId + ":" + m.id}
              onClick={() =>
                m.profileId === state.profileId ? open("editMeal", { entry: m }) : go("settings")
              }
            >
              <strong>
                {m.profileName} · {m.date} · {m.meal}
              </strong>
              <span>
                {portionText(batch, m.batchPortions)} · {fmt(totals(m.items).kcal)} 千卡
                {m.profileId !== state.profileId ? " · 切换档案更正" : ""}
              </span>
            </button>
          ))
        ) : (
          <Empty title="尚未记录吃过" text="不会因为完成制作而增加今日摄入。" />
        )}
      </Section>
    </>
  );
}
