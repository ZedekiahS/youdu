import React from "react";
import {
  removeRecord,
  restoreRecord,
  undoRecordCorrection,
  recordKinds,
  workoutRestoreConflict,
} from "./record-history.js";
import { Btn, Section, fmt } from "./ui";
import { recipeById, foodById, exerciseById } from "./model";
import { confirmRecovered, recoveredGroups } from "./recovered-records.js";
import { amountUnit } from "./nutrition-core.js";
import { recipeAmounts } from "./preparation-state.js";
import { profileFields } from "./sync-merge.js";

function setSummary(w) {
  return w.completedSets?.length
    ? " · " +
        w.completedSets
          .map(
            (m) =>
              (exerciseById[m.exerciseId]?.name || m.exerciseId) +
              " 第" +
              m.set +
              "组 " +
              m.reps +
              "次",
          )
          .join("、")
    : "";
}
function describeChange({ kind, id }, r) {
  if (kind === "profile") return String(r || "未设置");
  if (kind === "shoppingServings") return r + " 份";
  if (kind === "weights") return r.date + " · " + r.value + " 千克";
  if (kind === "measurements") return r.date + " · " + r.kind + " " + r.value + " 厘米";
  if (kind === "indicators")
    return [r.date, r.name, (r.comparator || "") + r.value + " " + r.unit, r.originalText]
      .filter(Boolean)
      .join(" · ");
  if (kind === "workouts")
    return (
      r.date +
      " · " +
      r.title +
      " · " +
      r.duration +
      " 分钟" +
      (r.sets || r.prescription ? " · " + r.sets + " 组" : "") +
      setSummary(r) +
      (r.prescription
        ? ""
        : r.planId
          ? " · 已关联 " + [r.planDate || r.date, r.planTime, r.planTitle].filter(Boolean).join(" ")
          : " · 单独记录")
    );
  if (kind === "pendingMeals")
    return [r.date, r.meal, r.title, r.amountText, r.note].filter(Boolean).join(" · ");
  if (kind === "customFoods")
    return [
      r.title,
      r.brand,
      r.basis === "100ml"
        ? "每 100 毫升"
        : r.basis === "serving"
          ? "每份 " + r.servingGrams + " 克"
          : "每 100 克",
      r.label.kcal + (r.label.energyUnit === "kJ" ? " 千焦" : " 千卡"),
      ...Object.entries({
        protein: "蛋白质",
        carbs: "碳水",
        fat: "脂肪",
        fiber: "膳食纤维",
        sodium: "钠",
      }).map(
        ([k, n]) => r.label[k] != null && n + " " + r.label[k] + (k === "sodium" ? " 毫克" : " 克"),
      ),
    ]
      .filter(Boolean)
      .join(" · ");
  const items =
    kind === "recipeDrafts" && recipeById[id]
      ? recipeAmounts(recipeById[id], r)
      : r.items || r.ingredients;
  const ingredients = items.map((i) => {
    const food = i.snapshot || foodById[i.foodId];
    return (food?.name || i.foodId) + " " + fmt(i.grams, 3) + " " + amountUnit(food);
  });
  return [
    r.date,
    r.meal,
    r.title || r.name,
    r.archived && "已归档",
    r.servings && r.servings + " 份",
    ingredients.join("、"),
    r.steps?.join("，"),
  ]
    .filter(Boolean)
    .join(" · ");
}

function EditedOptions({ group, state, index }) {
  const { kind, id, byDate } = group;
  const title =
    group.title ||
    (kind === "profile" ? profileFields[id] : recordKinds[kind]) ||
    (kind === "shoppingServings" ? "备餐份数" : "配方");
  const name = state.customRecipes?.[id]?.name || recipeById[id]?.name;
  return (
    <fieldset>
      <legend>
        {title}
        {name && " · " + name}
      </legend>
      {group.removed && (
        <>
          <p>
            {group.deletedHere ? "本机" : "同步副本"}删除时 · {describeChange(group, group.removed)}
          </p>
          <p>
            {group.deletedHere ? "同步副本" : "本机"}更正后 · {describeChange(group, group.edited)}
          </p>
        </>
      )}
      {group.options.map(({ value, record, label }) => (
        <label key={value} className="check-row">
          <input type="radio" required name={"group" + index} value={value} />
          {label ? (
            <span>{label}</span>
          ) : (
            <span>
              {group.recovered
                ? record.id === id
                  ? "当前计入"
                  : "另一份记录"
                : (byDate ? state.weights.some((w) => w.id === record.id) : value === "local")
                  ? "本机"
                  : "同步副本"}{" "}
              · {describeChange(group, record)}
            </span>
          )}
        </label>
      ))}
      {byDate && <p>未选中的读数会移到已删除记录，可恢复。</p>}
      {group.recovered && (
        <p>
          这几条来自同一次{kind === "workouts" ? "训练" : "待核对饮食"}
          。只计入选中的一条，其余保留在已删除记录里。
        </p>
      )}
    </fieldset>
  );
}

export function RecoveredReview({ kind, state, update, notify, compareId }) {
  const groups = recoveredGroups(state, kind, compareId);
  if (!groups.length) return null;
  return (
    <RecordReview
      groups={groups}
      state={state}
      onConfirm={(choices) => {
        if (update((s) => confirmRecovered(s, recoveredGroups(s, kind, compareId), choices)))
          notify("已核对，统计只计入选中的记录");
      }}
    />
  );
}
export function RecordReview({ groups, state, busy, onConfirm, onCancel }) {
  if (!groups?.length) return null;
  const edits = !!groups[0].options;
  return (
    <form
      className="form workout-review"
      aria-label={edits ? (onCancel ? "核对同步记录" : "核对重复记录") : "核对重复训练"}
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        onConfirm(new Map(groups.map((group, i) => [group.key, data.get("group" + i)])));
      }}
    >
      {edits ? (
        <p>
          {groups[0].removed
            ? "两端对同一条记录做了更正和删除。请选择是否保留这条记录。"
            : groups[0].kind === "reports"
              ? "一端已永久删除报告，另一端有指标变动。请确认是否重新同步原件。"
              : onCancel
                ? "请选择每一项要保留的版本。确认后会用选中的内容同步到两端。"
                : "同一次记录只计入一条，请核对要保留的版本。"}
        </p>
      ) : (
        <p>同一安排有多条完成记录。多记的会移到已删除记录，可恢复。确实练了多次可全部保留。</p>
      )}
      {edits
        ? groups.map((group, i) => (
            <EditedOptions key={group.key} group={group} state={state} index={i} />
          ))
        : groups.map(({ key, records }, i) => (
            <fieldset key={key}>
              <legend>
                {records[0].title} · {records.length} 条
              </legend>
              {records.map((w, index) => (
                <label key={w.id} className="check-row">
                  <input type="radio" required name={"group" + i} value={"keep:" + w.id} />
                  <span>
                    只留第 {index + 1} 条 · {w.date} · {w.duration} 分钟
                    {(w.sets > 0 || w.prescription) && " · " + w.sets + " 组"}
                    {setSummary(w)}
                    {state.workouts.some((x) => x.id === w.id) ? "（本机已有）" : "（同步副本）"}
                  </span>
                </label>
              ))}
              <label className="check-row">
                <input type="radio" required name={"group" + i} value="all" />
                <span>全部保留，第一条关联计划，其余单独记录</span>
              </label>
            </fieldset>
          ))}
      <div className="workflow-actions">
        <Btn type="submit" disabled={busy}>
          {onCancel ? "确认并继续同步" : edits ? "确认保留记录" : "确认训练记录"}
        </Btn>
        {onCancel && (
          <Btn kind="secondary" type="button" onClick={onCancel} disabled={busy}>
            取消同步
          </Btn>
        )}
      </div>
    </form>
  );
}
export function RemoveRecord({ kind, record, update, notify }) {
  return (
    <button
      className="text-link"
      aria-label={`删除${record.title || record.kind || record.date}${recordKinds[kind]}记录`}
      onClick={() => {
        if (update((s) => removeRecord(s, kind, record.id)))
          notify("已移入本页的已删除记录，可随时恢复");
      }}
    >
      删除
    </button>
  );
}
export function UndoCorrection({ kind, record, update, notify }) {
  return record.corrections?.length ? (
    <button
      className="text-link"
      onClick={() => {
        if (update((s) => undoRecordCorrection(s, kind, record.id)))
          notify("已撤销最近一次更正，汇总已更新");
      }}
    >
      撤销最近更正
    </button>
  ) : null;
}
export function DeletedRecords({ kind, state, update, notify }) {
  const records = (state.deletedRecords || []).filter((d) => d.kind === kind);
  if (!records.length) return null;
  return (
    <Section
      title={`已删除的${recordKinds[kind]}记录（${records.length}）`}
      sub="可恢复，尚未永久清除"
    >
      <details>
        <summary>查看并恢复</summary>
        <p>已删除记录不计入统计，仍保存在当前档案及备份中。</p>
        {records
          .slice()
          .reverse()
          .map((entry) => {
            if (entry.duplicateOf && state[kind].some((r) => r.id === entry.duplicateOf))
              return (
                <div className="training-history" key={entry.record.id}>
                  <p>{describeChange(entry, entry.record)}（未计入）</p>
                  {entry.needsReview ? (
                    <p>请在本页上方核对这条记录。</p>
                  ) : (
                    <details>
                      <summary>重新选择版本</summary>
                      <RecoveredReview
                        kind={kind}
                        state={state}
                        update={update}
                        notify={notify}
                        compareId={entry.duplicateOf}
                      />
                    </details>
                  )}
                </div>
              );
            const { record } = entry,
              conflict = workoutRestoreConflict(state, entry);
            return (
              <div className="training-history" key={record.id}>
                <strong>{record.title || record.kind || recordKinds[kind]}</strong>
                <p>
                  {record.date} ·{" "}
                  {kind === "indicators"
                    ? `${record.name} ${record.comparator} ${record.value} ${record.unit}`
                    : kind === "pendingMeals"
                      ? `${record.meal} · ${record.amountText}`
                      : kind === "meals"
                        ? record.meal
                        : kind === "plans"
                          ? record.time
                          : kind === "customFoods"
                            ? record.brand || "本人按标签录入"
                            : kind === "workouts"
                              ? `${record.duration} 分钟 · ${record.sets} 组`
                              : `${record.value} ${kind === "weights" ? "千克" : "厘米"}`}
                </p>
                {conflict && <p>{conflict}。可按原日期恢复这条活动，解除与安排的关联。</p>}
                <Btn
                  kind="secondary"
                  onClick={() => {
                    if (
                      update((s) => restoreRecord(s, kind, record.id, { detachPlan: !!conflict }))
                    )
                      notify(conflict ? "已按原日期恢复活动记录" : "已恢复原记录及其历史版本");
                  }}
                >
                  {conflict ? "仅恢复活动记录" : "恢复这条记录"}
                </Btn>
              </div>
            );
          })}
      </details>
    </Section>
  );
}
