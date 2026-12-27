import { DateInput } from "./DateInput";
import { reviseRecord } from "./record-history.js";
import { RemoveRecord, DeletedRecords, UndoCorrection } from "./RecordRecovery";
import { WeightChart } from "./Pages";
import React, { useState, useEffect, useRef } from "react";
import { indicatorSeries } from "./report-management.js";
import { TODAY, uid } from "./model";
import { Btn, Section, Empty } from "./ui";
function IndicatorHistory({ state, open }) {
  const groups = indicatorSeries(state.indicators);
  const [key, setKey] = useState("");
  const current = groups.find((g) => g.key === key) || groups[0];
  if (!current) return null;
  return (
    <Section title="跨报告变化" sub="仅对照同名、同单位的指标，按报告日期排列">
      <label className="form">
        查看指标
        <select value={current.key} onChange={(e) => setKey(e.target.value)}>
          {groups.map((g) => (
            <option value={g.key} key={g.key}>
              {g.name}（{g.unit}）
            </option>
          ))}
        </select>
      </label>
      {current.rows.map((row, i) => {
        const prev = current.rows[i + 1];
        const report = state.reports.find((r) => r.id === row.reportId);
        const diff =
          prev && prev.date !== row.date && row.comparator === "=" && prev.comparator === "="
            ? Number((row.value - prev.value).toPrecision(10))
            : null;
        return (
          <button key={row.id} className="source-row" onClick={() => open("preview", { report })}>
            <div>
              <strong>
                {row.date} · {row.comparator} {row.value} {row.unit}
              </strong>
              <p>
                {report.name}
                {diff != null &&
                  " · 比上次 " +
                    (diff === 0 ? "持平" : (diff > 0 ? "+" : "") + diff + " " + row.unit)}
              </p>
            </div>
            <span>原件 →</span>
          </button>
        );
      })}
    </Section>
  );
}
export function BodyRecords({ state, update, open, notify, initialReportId }) {
  const [edit, setEdit] = useState(null),
    [trend, setTrend] = useState("腰围"),
    [indicatorEdit, setIndicatorEdit] = useState(null),
    [selected, setSelected] = useState(initialReportId || state.reports[0]?.id),
    [customDate, setCustomDate] = useState(null),
    [sequence, setSequence] = useState(0);
  const report = state.reports.find((r) => r.id === selected);
  const form = useRef(null);
  const checked = useRef(null);
  useEffect(() => {
    if (sequence > 0) form.current?.elements.namedItem("name")?.focus();
    else if (initialReportId || indicatorEdit) form.current?.scrollIntoView({ block: "start" });
  }, [initialReportId, indicatorEdit, sequence]);
  function chooseReport(id) {
    const next = state.reports.find((r) => r.id === id);
    if (
      customDate &&
      customDate !== report?.date &&
      customDate !== next?.date &&
      !window.confirm("已手动填写日期，切换原件并改用该报告的日期吗？")
    )
      return;
    setSelected(id);
    setCustomDate(null);
    if (checked.current) checked.current.checked = false;
  }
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
        unlinkedReportId: undefined,
        date: f.date,
        name: f.name.trim(),
        value: Number(f.value),
        comparator: f.comparator,
        unit: f.unit.trim(),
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
      setSequence((n) => n + 1);
      notify("指标已保存，可继续录入同一份报告");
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
          <form
            className="form indicator-entry"
            aria-label="录入报告指标"
            key={indicatorEdit?.id || "new-indicator" + sequence}
            ref={form}
            onSubmit={indicator}
          >
            <label>
              对应原件
              <select
                name="reportId"
                required
                value={report?.id || ""}
                onChange={(e) => chooseReport(e.target.value)}
              >
                {!report && <option value="">请重新选择原件</option>}
                {state.reports.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name} · {r.date}
                  </option>
                ))}
              </select>
            </label>
            {report && (
              <button
                type="button"
                className="text-link"
                onClick={() => open("preview", { report })}
              >
                对照原件 · {report.name}
              </button>
            )}
            <div className="form-grid">
              <label>
                报告日期
                <input
                  type="date"
                  name="date"
                  max={TODAY}
                  value={customDate ?? report?.date ?? ""}
                  onChange={(e) => setCustomDate(e.target.value)}
                  required
                />
              </label>
              <label>
                指标名称
                <input
                  name="name"
                  defaultValue={indicatorEdit?.name}
                  required
                  pattern={String.raw`.*\S.*`}
                  maxLength="60"
                />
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
                <input
                  name="unit"
                  defaultValue={indicatorEdit?.unit}
                  pattern={String.raw`.*\S.*`}
                  maxLength="30"
                  required
                />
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
              <input ref={checked} type="checkbox" required />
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
      <IndicatorHistory state={state} open={open} />
      <Section title={state.indicators.some((i) => i.unlinkedReportId) ? "报告指标" : "已核对指标"}>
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
            {i.unlinkedReportId ? (
              <p role="status">原件待重新关联。请先添加对应报告，再对照原件核对这条指标。</p>
            ) : (
              <button
                className="text-link"
                onClick={() => {
                  const report = state.reports.find((r) => r.id === i.reportId);
                  if (report) open("preview", { report });
                }}
              >
                核对原件
              </button>
            )}
            <div className="workflow-actions">
              {(!i.unlinkedReportId || !!state.reports.length) && (
                <button
                  className="text-link"
                  onClick={() => {
                    setSelected(i.reportId);
                    setCustomDate(i.date);
                    setIndicatorEdit(i);
                  }}
                >
                  {i.unlinkedReportId ? "重新关联原件" : "更正指标"}
                </button>
              )}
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
