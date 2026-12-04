import { DateInput } from "./DateInput";
import { reviseRecord } from "./record-history.js";
import { RemoveRecord, DeletedRecords, UndoCorrection } from "./RecordRecovery";
import { WeightChart } from "./Pages";
import React, { useState } from "react";
import { TODAY, uid } from "./model";
import { Btn, Section, Empty } from "./ui";
export function BodyRecords({ state, update, open, notify }) {
  const [edit, setEdit] = useState(null),
    [trend, setTrend] = useState("腰围"),
    [indicatorEdit, setIndicatorEdit] = useState(null);
  function measure(e) {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget));
    const saved = update((s) => {
      s.measurements ||= [];
      const old = edit ? s.measurements.find((x) => x.id === edit.id) : null;
      if (edit && !old) throw Error("原测量记录已删除，请先恢复或取消更正");
      const data = {
        id: old?.id || uid(),
        ownerId: s.profileId,
        date: f.date,
        kind: f.kind,
        value: Number(f.value),
        unit: "cm",
        source: "手动测量",
      };
      if (old) {
        reviseRecord(s, "measurements", old.id, data);
      } else s.measurements.push(data);
    });
    if (!saved) return;
    setEdit(null);
    notify("围度已保存");
  }
  function indicator(e) {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget));
    const ok = update((s) => {
      if (!s.reports.some((r) => r.id === f.reportId)) throw Error("报告已不存在，请重新选择");
      const data = {
        ownerId: s.profileId,
        reportId: f.reportId,
        date: f.date,
        name: f.name,
        value: Number(f.value),
        comparator: f.comparator,
        unit: f.unit,
        reference: f.reference,
        originalText: f.originalText,
        location: f.location,
        confirmed: true,
        source: "原件人工录入",
      };
      if (indicatorEdit) reviseRecord(s, "indicators", indicatorEdit.id, data);
      else {
        s.indicators ||= [];
        s.indicators.push({ id: uid(), ...data, createdAt: new Date().toISOString() });
      }
    });
    if (ok) {
      setIndicatorEdit(null);
      e.currentTarget.reset();
      notify("指标已保存，可回查原件");
    }
  }

  return (
    <>
      <Section title="围度测量与更正">
        <form className="form" key={edit?.id || "new"} onSubmit={measure}>
          <div className="form-grid">
            <label>
              日期
              <DateInput name="date" max={TODAY} defaultValue={edit?.date || undefined} required />
            </label>
            <label>
              测量部位
              <select name="kind" defaultValue={edit?.kind || "腰围"}>
                <option>腰围</option>
                <option>臀围</option>
                <option>胸围</option>
                <option>大腿围</option>
              </select>
            </label>
            <label>
              厘米
              <input
                type="number"
                name="value"
                min="10"
                max="250"
                step="0.1"
                defaultValue={edit?.value || ""}
                required
              />
            </label>
          </div>
          <Btn>{edit ? "保存更正" : "保存围度"}</Btn>
          {edit && (
            <Btn type="button" kind="secondary" onClick={() => setEdit(null)}>
              取消更正
            </Btn>
          )}
        </form>
        {(state.measurements || [])
          .slice()
          .sort((a, b) => b.date.localeCompare(a.date))
          .map((m) => (
            <div className="training-history" key={m.id}>
              <button className="text-link" onClick={() => setEdit(m)}>
                {m.date} · {m.kind} · {m.value} cm · 更正
              </button>
              <div className="workflow-actions">
                <UndoCorrection kind="measurements" record={m} update={update} notify={notify} />
                <RemoveRecord kind="measurements" record={m} update={update} notify={notify} />
              </div>
            </div>
          ))}
      </Section>
      <DeletedRecords kind="measurements" state={state} update={update} notify={notify} />
      <Section
        title="围度趋势"
        helpTitle="围度趋势说明"
        help="测量点来自原始记录，未记录日期不补值。"
      >
        <label className="form">
          查看部位
          <select value={trend} onChange={(e) => setTrend(e.target.value)}>
            {["腰围", "臀围", "胸围", "大腿围"].map((k) => (
              <option key={k}>{k}</option>
            ))}
          </select>
        </label>
        <WeightChart
          unit="厘米"
          label={trend}
          weights={(state.measurements || [])
            .filter((m) => m.kind === trend)
            .slice()
            .sort((a, b) => a.date.localeCompare(b.date))}
        />
      </Section>
      <Section title="报告指标人工核对" sub="请对照报告填写">
        {state.reports.length ? (
          <form className="form" key={indicatorEdit?.id || "new-indicator"} onSubmit={indicator}>
            <label>
              对应原件
              <select name="reportId" defaultValue={indicatorEdit?.reportId}>
                {state.reports.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name} · {r.date}
                  </option>
                ))}
              </select>
            </label>
            <div className="form-grid">
              <label>
                报告日期
                <DateInput name="date" max={TODAY} defaultValue={indicatorEdit?.date} required />
              </label>
              <label>
                指标名称
                <input name="name" defaultValue={indicatorEdit?.name} required maxLength="60" />
              </label>
              <label>
                比较符号
                <select name="comparator" defaultValue={indicatorEdit?.comparator}>
                  <option>=</option>
                  <option>&lt;</option>
                  <option>&gt;</option>
                  <option>≤</option>
                  <option>≥</option>
                </select>
              </label>
              <label>
                数值
                <input
                  type="number"
                  name="value"
                  defaultValue={indicatorEdit?.value}
                  step="any"
                  required
                />
              </label>
              <label>
                单位
                <input name="unit" defaultValue={indicatorEdit?.unit} maxLength="30" required />
              </label>
              <label>
                报告所列参考范围
                <input
                  name="reference"
                  defaultValue={indicatorEdit?.reference}
                  maxLength="100"
                  placeholder="照原件填写；未列出可留空"
                />
              </label>
            </div>
            <label>
              原件页码/位置
              <input
                name="location"
                defaultValue={indicatorEdit?.location}
                required
                maxLength="100"
                placeholder="例如第1页，第2项"
              />
            </label>
            <label>
              原文
              <textarea
                name="originalText"
                defaultValue={indicatorEdit?.originalText}
                required
                maxLength="1000"
              />
            </label>
            <label className="check-row">
              <input type="checkbox" required />
              我已对照原件核对
            </label>
            <Btn>{indicatorEdit ? "保存指标更正" : "保存核对指标"}</Btn>
            {indicatorEdit && (
              <Btn type="button" kind="secondary" onClick={() => setIndicatorEdit(null)}>
                取消更正
              </Btn>
            )}
          </form>
        ) : (
          <Empty title="请先在报告资料中保存一份原件" />
        )}
      </Section>
      <Section title="已核对指标">
        {(state.indicators || []).map((i) => (
          <div className="training-history" key={i.id}>
            <strong>
              {i.name} {i.comparator} {i.value} {i.unit}
            </strong>
            <p>
              {i.date} · 原件位置：{i.location}
              <br />
              报告参考范围：{i.reference || "原件未列出"}
              <br />
              原文：{i.originalText}
            </p>
            <button
              className="text-link"
              onClick={() => {
                const report = state.reports.find((r) => r.id === i.reportId);
                if (report) open("preview", { report });
              }}
            >
              核对原件
            </button>
            <div className="workflow-actions">
              <button className="text-link" onClick={() => setIndicatorEdit(i)}>
                更正指标
              </button>
              <UndoCorrection kind="indicators" record={i} update={update} notify={notify} />
              <RemoveRecord kind="indicators" record={i} update={update} notify={notify} />
            </div>
          </div>
        ))}
        <DeletedRecords kind="indicators" state={state} update={update} notify={notify} />
        <p className="muted">仅整理报告指标，不提供诊断或治疗建议。</p>
      </Section>
    </>
  );
}
