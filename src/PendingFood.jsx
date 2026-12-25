import { DateInput } from "./DateInput";
import React, { useState, useRef } from "react";
import { TODAY, uid } from "./model";
import { mealSlotNow } from "./day-clock.js";
import { Btn, Section, Note } from "./ui";
import { RemoveRecord, DeletedRecords } from "./RecordRecovery";
import { pendingInRange } from "./pending-food";
export function PendingNotice({ state, from = TODAY, to = from }) {
  const count = pendingInRange(state, from, to).length;
  return count ? (
    <Note>
      还有 {count} 条已吃的食物待核对，尚未计入营养数值；以下统计仅含已核对部分，不能视为完整摄入。
    </Note>
  ) : null;
}
export function PendingMatch({ state, update }) {
  const matching = (state.pendingMeals || []).find((m) => m.id === state.recordContext?.pendingId);
  return matching ? (
    <Note>
      正在补全：{matching.title} · {matching.amountText}。请选择真正匹配的食品或菜谱，再核对克数。
      <button
        className="text-link"
        onClick={() =>
          update((s) => {
            delete s.recordContext;
          })
        }
      >
        取消补全，保留原记录
      </button>
    </Note>
  ) : null;
}
export function PendingFood({
  state,
  update,
  notify,
  go,
  date = TODAY,
  query = "",
  showHistory = true,
}) {
  const [editing, setEditing] = useState(false),
    id = useRef(uid()),
    pending = state.pendingMeals || [];
  function save(e) {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget));
    const ok = update((s) => {
      s.pendingMeals ||= [];
      if (s.pendingMeals.some((m) => m.id === id.current)) return;
      s.pendingMeals.push({
        id: id.current,
        ownerId: s.profileId,
        title: f.title.trim(),
        date: f.date,
        meal: f.meal,
        amountText: f.amountText.trim(),
        note: f.note.trim(),
        source: "用户原始文字；营养待核对",
        createdAt: new Date().toISOString(),
      });
      s.completeness[f.date] = "partial";
    });
    if (ok) {
      id.current = uid();
      setEditing(false);
      notify("已保留实际摄入文字，未填入猜测的营养数值");
      go("food/diary/" + f.date);
    }
  }
  return (
    <>
      {showHistory && <PendingMatch state={state} update={update} />}
      <Btn kind="secondary" aria-expanded={editing} onClick={() => setEditing((v) => !v)}>
        {editing ? "收起手动记录" : "手动记录"}
      </Btn>
      {editing && (
        <Section title="记录吃过的食物" sub="先记下名称和份量，营养信息稍后补全。">
          <form className="form" onSubmit={save}>
            <label>
              食品或菜名
              <input
                name="title"
                defaultValue={query}
                maxLength="100"
                pattern={String.raw`.*\S.*`}
                title="请输入食品或菜名"
                required
              />
            </label>
            <div className="form-grid">
              <label>
                摄入日期
                <DateInput
                  name="date"
                  defaultValue={state.recordContext?.date || date}
                  max={TODAY}
                  required
                />
              </label>
              <label>
                餐次
                <select name="meal" defaultValue={state.recordContext?.meal || mealSlotNow()}>
                  {["早餐", "午餐", "晚餐", "加餐"].map((m) => (
                    <option key={m}>{m}</option>
                  ))}
                </select>
              </label>
            </div>
            <label>
              实际吃了多少
              <input
                name="amountText"
                placeholder="例如一碗、半包；称过可写克数"
                maxLength="100"
                pattern={String.raw`.*\S.*`}
                title="请说明实际吃的份量"
                required
              />
            </label>
            <label>
              原始信息或包装文字
              <textarea
                name="note"
                maxLength="2000"
                placeholder="可写品牌、配料、购买地点或包装原文；不会自动识别为营养数据"
              />
            </label>
            <Btn type="submit">保存待核对记录</Btn>
          </form>
        </Section>
      )}
      {showHistory && pending.length > 0 && (
        <Section title="待核对的实际摄入" sub="这些记录尚未计入营养总量">
          {pending
            .slice()
            .reverse()
            .map((m) => (
              <div className="training-history" key={m.id}>
                <strong>{m.title}</strong>
                <p>
                  {m.date} · {m.meal} · {m.amountText}
                  <br />
                  {m.note}
                </p>
                <div className="workflow-actions">
                  <Btn
                    kind="secondary"
                    onClick={() => {
                      go("food/foods", { date: m.date, meal: m.meal, pendingId: m.id });
                    }}
                  >
                    查找对应食品或菜谱
                  </Btn>
                  <RemoveRecord kind="pendingMeals" record={m} update={update} notify={notify} />
                </div>
              </div>
            ))}
        </Section>
      )}
      {showHistory && (
        <DeletedRecords kind="pendingMeals" state={state} update={update} notify={notify} />
      )}
    </>
  );
}
