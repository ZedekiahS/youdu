import React, { useRef, useState } from "react";
import { DateInput } from "./DateInput";
import { TODAY, uid } from "./model";
import { reviseRecord } from "./record-history.js";
import { labelFood, energyMismatch } from "./label-food.js";
import { amountUnit, calculate, nutrientLabels } from "./nutrition-core.js";
import { Btn, Note, Nutri, fmt } from "./ui";

const numberOf = (v) => (v == null || v === "" ? null : Number(v));
function readForm(form) {
  const f = Object.fromEntries(new FormData(form));
  return {
    title: f.title.trim(),
    brand: f.brand.trim(),
    date: f.date,
    basis: f.basis,
    servingGrams: f.basis === "serving" ? numberOf(f.servingGrams) : null,
    ...(f.basis === "100ml" ? { bottleMl: numberOf(f.bottleMl) } : {}),
    label: {
      energyUnit: f.energyUnit,
      ...Object.fromEntries(Object.keys(nutrientLabels).map((k) => [k, numberOf(f[k])])),
    },
  };
}
export function LabelFoodForm({ entry, name = "", update, notify, close, go, onSaved }) {
  const id = useRef(entry?.id || "custom-" + uid()).current,
    [draft, setDraft] = useState(entry || { basis: "100g", label: { energyUnit: "kJ" } }),
    [error, setError] = useState("");
  let food, problem;
  try {
    food = labelFood({ ...draft, id, revision: "preview", title: draft.title || "预览" });
  } catch (e) {
    problem = e.message;
  }
  const mismatch = food && energyMismatch(food);
  function submit(e) {
    e.preventDefault();
    const data = {
      ...readForm(e.currentTarget),
      revision: `label-${TODAY}-${uid().slice(0, 8)}`,
    };
    try {
      labelFood({ ...data, id });
    } catch (err) {
      setError(err.message);
      return;
    }
    const saved = update((s) => {
      if (entry) reviseRecord(s, "customFoods", id, data);
      else if (!s.customFoods.some((f) => f.id === id))
        s.customFoods.push({
          id,
          ownerId: s.profileId,
          ...data,
          createdAt: new Date().toISOString(),
        });
    });
    if (!saved) return;
    notify(entry ? "已更正，以前的饮食记录不变" : "已存入我的食品，尚未计入摄入");
    close();
    if (onSaved) onSaved(labelFood({ ...data, id }));
    else go("food-detail/" + id);
  }
  const amount = (key, unit, props) => (
    <label key={key}>
      {nutrientLabels[key]}（{unit}）
      <input
        name={key}
        type="number"
        inputMode="decimal"
        min="0"
        step="any"
        defaultValue={entry?.label[key] ?? ""}
        {...props}
      />
    </label>
  );
  return (
    <form
      className="form"
      onSubmit={submit}
      onChange={(e) => {
        setDraft(readForm(e.currentTarget));
        setError("");
      }}
    >
      <div className="form-grid">
        <label>
          食品名称
          <input
            name="title"
            defaultValue={entry?.title ?? name}
            maxLength="100"
            pattern={String.raw`.*\S.*`}
            title="请输入食品名称"
            required
          />
        </label>
        <label>
          品牌或规格（可选）
          <input name="brand" defaultValue={entry?.brand} maxLength="100" />
        </label>
        <label>
          标签按什么标示
          <select name="basis" defaultValue={draft.basis}>
            <option value="100g" disabled={entry?.basis === "100ml"}>
              每 100 克
            </option>
            <option value="100ml" disabled={entry && entry.basis !== "100ml"}>
              每 100 毫升
            </option>
            <option value="serving" disabled={entry?.basis === "100ml"}>
              每份
            </option>
          </select>
        </label>
        {draft.basis === "serving" && (
          <label>
            每份多少克
            <input
              name="servingGrams"
              type="number"
              inputMode="decimal"
              min="0.1"
              max="5000"
              step="any"
              defaultValue={entry?.servingGrams ?? ""}
              required
            />
          </label>
        )}
        {draft.basis === "100ml" && (
          <label>
            整瓶容量（毫升，可选）
            <input
              name="bottleMl"
              type="number"
              inputMode="decimal"
              min="0.2"
              max="10000"
              step="any"
              placeholder="例如 500"
              defaultValue={entry?.bottleMl ?? ""}
            />
          </label>
        )}
      </div>
      {entry && <p className="muted">克与毫升不能直接换算。更换计量单位请另建食品。</p>}
      {draft.basis === "100ml" && (
        <p className="muted">按每 100 毫升填写营养。填入容量后可直接记录整瓶或半瓶。</p>
      )}
      <div className="form-grid">
        <label className="label-energy-field">
          能量
          <span className="label-energy">
            <input
              name="kcal"
              aria-label="能量"
              type="number"
              inputMode="decimal"
              min="0"
              step="any"
              defaultValue={entry?.label.kcal ?? ""}
              required
            />
            <select name="energyUnit" aria-label="能量单位" defaultValue={draft.label.energyUnit}>
              <option value="kJ">千焦 kJ</option>
              <option value="kcal">千卡 kcal</option>
            </select>
          </span>
        </label>
        {amount("protein", "克")}
        {amount("fat", "克")}
        {amount("carbs", "克")}
        {amount("fiber", "克", { placeholder: "未标示就留空" })}
        {amount("sodium", "毫克")}
        <label>
          核对标签的日期
          <DateInput name="date" defaultValue={entry?.date} max={TODAY} required />
        </label>
      </div>
      {food ? (
        <>
          <div className="form-subtitle">折合每 100 {amountUnit(food)}</div>
          <Nutri value={calculate([{ foodId: food.id, grams: 100, snapshot: food }])} detailed />
        </>
      ) : (
        draft.label.kcal != null && (
          <p role="status" className="muted">
            {problem}
          </p>
        )
      )}
      {mismatch && (
        <Note tone="warning">
          按蛋白质、脂肪和碳水推算约 {fmt(mismatch)}{" "}
          千卡，和填写的能量差得较多。请核对单位是千焦还是千卡；含酒精或糖醇的食品可以忽略。
        </Note>
      )}
      {error && <p role="alert">{error}</p>}
      <Btn type="submit">{entry ? "保存更正" : "存入我的食品"}</Btn>
    </form>
  );
}
export function LabelSource({ food }) {
  return (
    <div className="food-source-content">
      <p>由你照包装填写，未经第三方核对。厂家改配方后，请按新标签更正。</p>
      <dl className="source-dl">
        <dt>品牌或规格</dt>
        <dd>{food.brand || "未填写"}</dd>
        {food.bottleMl != null && (
          <>
            <dt>整瓶容量</dt>
            <dd>{food.bottleMl} 毫升</dd>
          </>
        )}
        <dt>核对标签</dt>
        <dd>{food.verifiedAt}</dd>
        <dt>版本</dt>
        <dd>{food.revision}</dd>
      </dl>
      {Object.entries(nutrientLabels).map(([k, label]) => (
        <div className="facts-row" key={k}>
          <span>{label}</span>
          <span>{food.fields[k].derivation}</span>
        </div>
      ))}
      <p className="muted">千焦按 1 千卡 = 4.184 千焦换算。标签未标示的项目按缺失处理。</p>
    </div>
  );
}
