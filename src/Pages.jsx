import { ReportDeletion, PendingReportDeletions } from "./ReportDeletion";
import { planStatus, togglePlanDone } from "./plan-state.js";
import { mealSlotNow } from "./day-clock.js";
import { adjustmentLabel } from "./workflows.js";
import { PendingNotice } from "./PendingFood";
import catalogMeta from "./catalog-meta.json";
import tfdaMeta from "./tfda-meta.json";
import packagedMeta from "../public/data/packaged/manifest.json";
import dishesMeta from "../public/data/dishes/manifest.json";
import fnddsMeta from "../public/data/fndds/manifest.json";
import mextMeta from "../public/data/mext/manifest.json";
import { RemoveRecord, DeletedRecords, UndoCorrection } from "./RecordRecovery";
import { BodyRecords } from "./BodyRecords";
import { PlanActions, ReminderControls } from "./PlanControls";
import { nutrientLabels, nutrientReading } from "./nutrition-core.js";
import React, { useState } from "react";
import {
  Plus,
  ArrowRight,
  ArrowLeft,
  ArrowUpRight,
  Scales,
  Ruler,
  Target,
  FileText,
  UploadSimple,
  Check,
  CalendarDots,
  ForkKnife,
  Barbell,
  CaretRight,
  ShieldCheck,
  Database,
} from "@phosphor-icons/react";
import { TODAY, recipes, totals, round, dateOffset, weekDates } from "./model";
import { validDate } from "./validate-profile";
import { Btn, Section, Empty, Note, Stat, LinkOut, fmt } from "./ui";
import { WeightChart, IntakeChart } from "./Charts.jsx";
import { weightAverages, weightTrend } from "./weight-trend.js";
import { WeeklyReport } from "./WeeklyReport";
export { WeightChart };
const signed = (n) => (n > 0 ? "+" : n < 0 ? "−" : "") + fmt(Math.abs(n), 1);
function WeightTrendSummary({ state }) {
  const t = weightTrend(state.weights, state.profile.targetWeight);
  if (!t) return null;
  if (t.average == null)
    return <p className="muted">7 天内测量两次以上，就能看到平均值和每周变化。</p>;
  return (
    <dl className="weight-trend">
      <div>
        <dt>7 天平均</dt>
        <dd>{fmt(t.average, 1)} 千克</dd>
        <dd>截至 {t.date.slice(5)}</dd>
      </div>
      <div>
        <dt>比前 7 天</dt>
        <dd>{t.change == null ? "暂无" : t.change === 0 ? "持平" : signed(t.change) + " 千克"}</dd>
        <dd>{t.change == null ? "前 7 天测量不足两次" : "两段平均值之差"}</dd>
      </div>
      <div>
        <dt>离目标</dt>
        <dd>
          {t.toGoal == null
            ? "未设目标"
            : t.toGoal === 0
              ? "已到目标"
              : fmt(Math.abs(t.toGoal), 1) + " 千克"}
        </dd>
        <dd>
          {t.toGoal == null
            ? "可在目标与计划里设置"
            : `目标 ${fmt(state.profile.targetWeight, 1)} 千克` +
              (t.closer
                ? `，一周${t.closer > 0 ? "近" : "远"}了 ${fmt(Math.abs(t.closer), 1)}`
                : "")}
        </dd>
      </div>
    </dl>
  );
}
export function BodyPage({ state, update, go, open, notify, route }) {
  const [tab, setTab] = useState(route[1] === "indicators" ? "测量与指标" : "身体概览");
  const [reportId, setReportId] = useState(null);
  const last = state.weights.at(-1);
  function saveProfile(e) {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget));
    const saved = update((s) => {
      s.profile = {
        ...s.profile,
        name: f.name,
        height: Number(f.height),
        preference: f.preference,
        constraints: f.constraints,
      };
    });
    if (saved) notify("基础资料已保存到本机");
  }
  return (
    <>
      <div className="page-heading">
        <div>
          <h1>身体资料</h1>
        </div>
        <Btn onClick={() => open("weight")}>
          <Plus size={18} />
          记录体重
        </Btn>
      </div>
      <div className="tabs">
        {["身体概览", "基础资料", "报告资料", "测量与指标"].map((t) => (
          <button
            key={t}
            className={tab === t ? "active" : ""}
            aria-pressed={tab === t}
            onClick={() => {
              setTab(t);
              setReportId(null);
            }}
          >
            {t}
          </button>
        ))}
      </div>
      {tab === "测量与指标" ? (
        <BodyRecords
          state={state}
          update={update}
          open={open}
          notify={notify}
          initialReportId={reportId}
        />
      ) : tab === "身体概览" ? (
        <>
          <div className="stat-grid">
            <Stat
              label="最近体重"
              value={last ? fmt(last.value, 1) : "—"}
              unit="千克"
              sub={last?.date || "尚未记录"}
              icon={Scales}
            />
            <Stat
              label="身高"
              value={state.profile.height}
              unit="厘米"
              empty="未填写"
              icon={Ruler}
              sub={
                <button className="text-link" onClick={() => setTab("基础资料")}>
                  编辑基础资料 <CaretRight size={14} />
                </button>
              }
            />
            <Stat
              label="阶段目标体重"
              value={state.profile.targetWeight}
              empty="未设置"
              unit="千克"
              sub={
                <button className="text-link" onClick={() => go("plan")}>
                  {state.profile.targetWeight ? state.profile.goal : "设置目标"}{" "}
                  <CaretRight size={14} />
                </button>
              }
              icon={Target}
              color="sage"
            />
          </div>
          <Section
            title="体重趋势"
            sub={
              last && `${state.weights[0].date} 至 ${last.date} · ${state.weights.length} 次测量`
            }
            helpTitle="如何阅读体重趋势"
            help="圆点为原始测量，连线仅帮助阅读，不代表每天都有记录。粗线是当天及之前 6 天内测量值的平均，至少测量两次才计算，没有测量的日子不补值。每周变化是最近 7 天平均减去再往前 7 天的平均。目标离现在的体重较远时，图上不画目标线。"
            action={
              <button className="text-link" onClick={() => go("progress")}>
                阶段复盘
                <ArrowRight size={16} />
              </button>
            }
          >
            <WeightTrendSummary state={state} />
            <WeightChart
              weights={state.weights}
              averages={weightAverages(state.weights)}
              target={state.profile.targetWeight}
            />
          </Section>
          <Section
            title="测量记录"
            helpTitle="测量记录与更正规则"
            help="同一天再次记录会更正当天数值；其他日期保留，更正历史可撤销。"
          >
            {!last && <p className="muted">记录体重后，可在这里查看和更正。</p>}
            {state.weights
              .slice()
              .reverse()
              .map((w) => (
                <div className="facts-row" key={w.id}>
                  <span>
                    {w.date}
                    <small>{w.source}</small>
                  </span>
                  <strong>{fmt(w.value, 1)} 千克</strong>
                  <button className="text-link" onClick={() => open("weight", { entry: w })}>
                    更正
                  </button>
                  <UndoCorrection kind="weights" record={w} update={update} notify={notify} />
                  <RemoveRecord kind="weights" record={w} update={update} notify={notify} />
                </div>
              ))}
          </Section>
          <DeletedRecords kind="weights" state={state} update={update} notify={notify} />
        </>
      ) : tab === "基础资料" ? (
        <Section title="个人资料">
          <form className="form wide-form" onSubmit={saveProfile}>
            <div className="form-grid">
              <label>
                称呼
                <input name="name" defaultValue={state.profile.name} maxLength="20" required />
              </label>
              <label>
                身高（厘米）
                <input
                  name="height"
                  type="number"
                  min="80"
                  max="250"
                  step="0.1"
                  defaultValue={state.profile.height}
                  required
                />
              </label>
            </div>
            <label>
              饮食偏好与生活条件
              <textarea
                name="preference"
                defaultValue={state.profile.preference}
                placeholder="例如：家常菜、外卖较多、午餐在食堂"
                maxLength="600"
              />
            </label>
            <label>
              需要考虑的限制（可选）
              <textarea
                name="constraints"
                defaultValue={state.profile.constraints}
                placeholder="例如：食物过敏、已有医生说明或运动限制。仅记录你明确提供的信息。"
                maxLength="1000"
              />
            </label>
            <div className="form-actions">
              <Btn type="submit">
                保存基础资料
                <Check size={18} />
              </Btn>
            </div>
          </form>
        </Section>
      ) : (
        <>
          <PendingReportDeletions state={state} update={update} notify={notify} />
          <Note>保存报告原件，指标需手动录入。</Note>
          <Section
            title="我的资料库"
            helpTitle="报告如何保存"
            help="图片与 PDF 原件保存在此浏览器，备份或同步时会包含原件。手动录入的指标与原件分开保存。"
            action={
              <Btn onClick={() => open("report")}>
                <UploadSimple size={18} />
                添加资料
              </Btn>
            }
          >
            {state.reports.length ? (
              state.reports.map((r) => (
                <div className="report-row" key={r.id}>
                  <span className="icon-tile beige">
                    <FileText size={26} />
                  </span>
                  <div>
                    <strong>{r.name}</strong>
                    <p>
                      {r.date} · {fmt(r.size / 1024)} KB
                      {r.status && r.status !== "未提取 · 待核对" && " · " + r.status}
                    </p>
                    {r.note && <span className="muted">{r.note}</span>}
                  </div>
                  <button className="text-link" onClick={() => open("preview", { report: r })}>
                    查看原件
                    <ArrowUpRight size={18} />
                  </button>
                  <button
                    className="text-link"
                    aria-label={"录入指标 " + r.name}
                    onClick={() => {
                      setReportId(r.id);
                      setTab("测量与指标");
                    }}
                  >
                    录入指标
                  </button>
                  <ReportDeletion report={r} state={state} update={update} notify={notify} />
                </div>
              ))
            ) : (
              <Empty
                title="把身体资料好好收起来"
                text="添加体检报告、测量截图或已有专业建议，后续可以返回原件核对。"
                action={
                  <Btn kind="secondary" onClick={() => open("report")}>
                    选择本机文件
                  </Btn>
                }
              />
            )}
          </Section>
        </>
      )}
    </>
  );
}
export function PlanPage({ state, update, go, open, notify, route }) {
  const selected = validDate(route[1]) ? route[1] : TODAY;
  const setSelected = (date) => go(date ? "plan/" + date : "plan", undefined, true);
  const days = weekDates(selected);
  const plans = state.plans
    .filter((p) => p.date === selected)
    .sort((a, b) => a.time.localeCompare(b.time));
  return (
    <>
      <div className="page-heading">
        <div>
          <h1>目标与计划</h1>
        </div>
        <Btn onClick={() => open("plan", { date: selected })}>
          <Plus size={18} />
          添加安排
        </Btn>
      </div>
      <section className="plan-targets">
        <div className="plan-target-title">
          <Target size={34} weight="duotone" />
          <div>
            <span>阶段目标</span>
            <h2>{state.profile.goal}</h2>
          </div>
        </div>
        <div>
          <span>目标体重</span>
          <strong>
            {state.profile.targetWeight ? `${state.profile.targetWeight} 千克` : "未设置"}
          </strong>
        </div>
        <div>
          <span>每日热量参考值{state.profile.kcal ? "（自定）" : ""}</span>
          <strong>{state.profile.kcal ? `${fmt(state.profile.kcal)} 千卡` : "未设置"}</strong>
        </div>
        <Btn kind="secondary" onClick={() => open("goal")}>
          调整目标
        </Btn>
      </section>
      <Section
        className="plan-calendar"
        title={`${Number(selected.slice(5, 7))} 月 ${Number(selected.slice(-2))} 日的安排`}
        sub={`${selected.slice(0, 4)} 年 · ${plans.length} 项安排`}
        action={
          <div className="week-controls">
            <button
              className="icon-btn"
              aria-label="上一周"
              onClick={() => setSelected(dateOffset(-7, selected))}
            >
              <ArrowLeft size={18} />
            </button>
            <button className="text-link" onClick={() => setSelected(null)}>
              今天
            </button>
            <button
              className="icon-btn"
              aria-label="下一周"
              onClick={() => setSelected(dateOffset(7, selected))}
            >
              <ArrowRight size={18} />
            </button>
          </div>
        }
      >
        <div className="week-strip">
          {days.map((d) => {
            const count = state.plans.filter((p) => p.date === d).length;
            const weekday = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"][
              new Date(d + "T12:00:00").getDay()
            ];
            return (
              <button
                className={`${d === selected ? "selected" : ""} ${d === TODAY ? "today" : ""}`}
                key={d}
                aria-label={`${d} ${weekday}${d === TODAY ? "，今天" : ""}，${count} 项安排`}
                aria-pressed={d === selected}
                onClick={() => setSelected(d)}
              >
                <span>{weekday}</span>
                <strong>{Number(d.slice(-2))}</strong>
                <small>{d === TODAY ? "今天" : `${Number(d.slice(5, 7))} 月`}</small>
                {count > 0 && <i aria-hidden="true" />}
              </button>
            );
          })}
        </div>
        <div className="plan-list">
          {plans.length ? (
            plans.map((p) => (
              <div className="plan-row" key={p.id}>
                <span className="timeline-time">{p.time}</span>
                <span className={`icon-tile ${p.type === "meal" ? "beige" : "sage"}`}>
                  {p.type === "meal" ? (
                    <ForkKnife size={22} />
                  ) : p.type === "workout" ? (
                    <Barbell size={22} />
                  ) : (
                    <CalendarDots size={22} />
                  )}
                </span>
                <div className="plan-name">
                  <strong>{p.title}</strong>
                  <p>{planStatus(p)}</p>
                </div>
                {p.type !== "workout" && (
                  <button
                    aria-label={`标记${p.title}${p.done ? "未完成" : "完成"}`}
                    className={`set-check ${p.done ? "done" : ""}`}
                    disabled={p.date > TODAY || p.skipped}
                    onClick={() =>
                      update((s) => {
                        togglePlanDone(s.plans.find((x) => x.id === p.id));
                      })
                    }
                  >
                    {p.done ? "已完成" : "完成"}
                  </button>
                )}
                <PlanActions plan={p} state={state} open={open} update={update} notify={notify} />
                {(p.type === "workout" || (p.type === "meal" && (p.ref || p.date <= TODAY))) && (
                  <button
                    className="text-link"
                    onClick={() =>
                      go(
                        p.type === "meal"
                          ? p.ref
                            ? "recipe/" + p.ref
                            : "food/diary/" + p.date
                          : "workout-plan/" + p.id,
                        p.type === "meal" && p.ref
                          ? { date: p.date, meal: mealSlotNow(new Date(p.date + "T" + p.time)) }
                          : undefined,
                      )
                    }
                  >
                    {p.type === "meal" ? "查看饮食" : "前往训练"}
                    <ArrowRight size={17} />
                  </button>
                )}
              </div>
            ))
          ) : (
            <button className="add-inline" onClick={() => open("plan", { date: selected })}>
              <Plus size={18} /> 为这一天添加安排
            </button>
          )}
        </div>
      </Section>
      <DeletedRecords kind="plans" state={state} update={update} notify={notify} />
      <div className="dashboard-lower">
        <Section title="日常提醒" sub="仅在打开应用时提醒">
          <label className="toggle-row">
            <span>
              <strong>开启提醒</strong>
              <small>
                {state.settings.reminderFrequency} · {state.settings.reminderTime}
              </small>
            </span>
            <input
              type="checkbox"
              role="switch"
              checked={state.settings.reminders}
              onChange={(e) =>
                update((s) => {
                  s.settings.reminders = e.target.checked;
                })
              }
            />
          </label>
          <details className="inline-disclosure">
            <summary>设置提醒时间与频率</summary>
            <div className="form-grid">
              <label>
                提醒时间
                <input
                  aria-label="提醒时间"
                  type="time"
                  value={state.settings.reminderTime}
                  onChange={(e) =>
                    update((s) => {
                      s.settings.reminderTime = e.target.value;
                    })
                  }
                />
              </label>
              <label>
                频率
                <select
                  aria-label="提醒频率"
                  value={state.settings.reminderFrequency}
                  onChange={(e) =>
                    update((s) => {
                      s.settings.reminderFrequency = e.target.value;
                    })
                  }
                >
                  {["每天一次", "工作日", "每周一次"].map((t) => (
                    <option key={t}>{t}</option>
                  ))}
                </select>
              </label>
              {state.settings.reminderFrequency === "每周一次" && (
                <label>
                  每周哪天
                  <select
                    aria-label="每周提醒日"
                    value={state.settings.reminderWeekday ?? 1}
                    onChange={(e) =>
                      update((s) => {
                        s.settings.reminderWeekday = Number(e.target.value);
                      })
                    }
                  >
                    {["周日", "周一", "周二", "周三", "周四", "周五", "周六"].map((d, i) => (
                      <option key={d} value={i}>
                        {d}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
            <ReminderControls state={state} update={update} />
          </details>
        </Section>
        <Section title="计划调整记录">
          {state.changes.length ? (
            state.changes
              .slice(-3)
              .reverse()
              .map((c) => (
                <div className="change-row" key={c.id}>
                  <strong>{c.reason}</strong>
                  <p>
                    {c.restored
                      ? "已恢复"
                      : c.kind === "training"
                        ? adjustmentLabel(c)
                        : c.kind === "plan"
                          ? "仅影响今天的安排"
                          : "阶段目标已更新"}
                  </p>
                </div>
              ))
          ) : (
            <p className="muted">还没有调整记录。修改阶段目标后，可以在这里查看调整记录。</p>
          )}
          {state.demo && (
            <button className="text-link" onClick={() => go("assistant/adjust")}>
              体验调整流程
              <ArrowRight size={16} />
            </button>
          )}
        </Section>
      </div>
    </>
  );
}
export function ProgressPage({ state, go, open, route }) {
  const range = route[1] === "week" ? "week" : route[1] === "14" ? 14 : 7;
  const span = range === "week" ? 7 : range;
  const from = dateOffset(-span + 1),
    ms = state.meals.filter((m) => m.date >= from && m.date <= TODAY),
    ws = state.workouts.filter((w) => w.date >= from && w.date <= TODAY),
    weights = state.weights.filter((w) => w.date >= from && w.date <= TODAY);
  const pendingDates = new Set(state.pendingMeals.map((m) => m.date));
  const days = Array.from({ length: span }, (_, i) => {
    const date = dateOffset(-span + 1 + i),
      entries = ms.filter((m) => m.date === date);
    const pending = pendingDates.has(date),
      recorded = pending || entries.length > 0;
    const status = pending
      ? "有待核对"
      : !recorded
        ? "未记录"
        : state.completeness[date] === "complete"
          ? "完整记录"
          : state.completeness[date] === "review"
            ? "待重新确认"
            : "部分记录";
    return {
      date,
      label: date.slice(5),
      kcal: entries.length ? round(totals(entries.flatMap((m) => m.items)).kcal) : null,
      recorded,
      status,
    };
  });
  const recordedDays = days.filter((d) => d.recorded).length,
    periodNutrition = ms.length ? totals(ms.flatMap((m) => m.items)) : null;
  return (
    <>
      <div className="page-heading">
        <div>
          <h1>进度与复盘</h1>
        </div>
        <div className="chips no-margin">
          {[7, 14, "week"].map((n) => (
            <button
              className={range === n ? "selected" : ""}
              aria-pressed={range === n}
              key={n}
              onClick={() => {
                if (n !== range) go(n === 7 ? "progress" : "progress/" + n, undefined, true);
              }}
            >
              {n === "week" ? "周报" : `近 ${n} 天`}
            </button>
          ))}
        </div>
      </div>
      {range === "week" ? (
        <WeeklyReport state={state} go={go} date={route[2]} />
      ) : (
        <>
          <div className="stat-grid">
            <Stat
              label="有饮食记录的天数"
              value={`${recordedDays} / ${span}`}
              sub="有记录不等于全天记录完整"
              icon={ForkKnife}
            />
            <Stat
              label="累计活动时间"
              value={ws.reduce((a, w) => a + w.duration, 0)}
              unit="分钟"
              sub={`${ws.length} 次实际活动`}
              icon={Barbell}
              color="sage"
            />
            <Stat
              label="体重测量次数"
              value={weights.length}
              unit="次"
              icon={Scales}
              sub={weights.length ? `最近 ${fmt(weights.at(-1).value, 1)} 千克` : "暂无测量记录"}
            />
          </div>
          <PendingNotice state={state} from={from} to={TODAY} />
          <Section
            title="已记录营养合计"
            sub={`${from} 至 ${TODAY}`}
            helpTitle="营养统计说明"
            help="合计来自这段时间已保存的食品及份量，不代表全天摄入。缺失字段不按零补齐，食品版本和计算依据可在明细中核对。"
          >
            <div className="period-nutrients">
              {Object.entries(nutrientLabels).map(([k, label]) => {
                const reading = periodNutrition && nutrientReading(periodNutrition, k);
                return (
                  <button key={k} onClick={() => go("trace/" + k + "/" + from + "/" + TODAY)}>
                    <span>
                      {label}
                      <CaretRight size={15} />
                    </span>
                    <strong>{reading ? reading.text : "暂无数据"}</strong>
                    {reading?.amount != null && <small> {reading.unit}</small>}
                  </button>
                );
              })}
            </div>
          </Section>
          <Section
            className="period-chart"
            title="每日已记录热量"
            sub="单位为千卡，空白表示暂无可计算数值。选择日期可查看饮食日记。"
          >
            <div className="chart-wrap">
              <IntakeChart days={days} target={state.profile.kcal} />
            </div>
            <div className="record-days">
              {days.map((d) => (
                <button
                  key={d.date}
                  className={d.recorded ? "recorded" : ""}
                  onClick={() => go("food/diary/" + d.date)}
                  title={d.date}
                >
                  {d.label}
                  <span>{d.status}</span>
                </button>
              ))}
            </div>
          </Section>
          <div className="dashboard-lower">
            <Section title="身体变化">
              {weights.length > 0 && <WeightTrendSummary state={state} />}
              <WeightChart
                weights={weights}
                averages={weightAverages(state.weights)}
                target={state.profile.targetWeight}
              />
              <button className="text-link" onClick={() => go("body")}>
                核对测量记录
                <ArrowRight size={16} />
              </button>
            </Section>
            <Section
              title="记录小结"
              helpTitle="小结如何生成"
              help="仅根据记录做简单汇总，不是 AI 健康评估。不会据此自动调整饮食目标，也不推断体重变化原因。"
            >
              <div className="observation">
                <div>
                  <h3>饮食记录覆盖</h3>
                  <p>
                    近 {span} 天中，{span - recordedDays} 天没有饮食记录，可补记或核对。
                  </p>
                </div>
              </div>
              <div className="observation">
                <div>
                  <h3>体重变化</h3>
                  <p>
                    {weights.length >= 2
                      ? `这一期间首末测量相差 ${fmt(weights.at(-1).value - weights[0].value, 1)} 千克。测量条件可能影响结果。`
                      : "当前测量不足两次，暂不计算体重变化。"}
                  </p>
                </div>
              </div>
            </Section>
          </div>
        </>
      )}
    </>
  );
}
export function SourcesPage({ go }) {
  return (
    <>
      <button className="back-link" onClick={() => go("settings")}>
        <ArrowLeft />
        我的与隐私
      </button>
      <div className="page-heading">
        <div>
          <h1>每一条信息，都有来处</h1>
        </div>
      </div>
      <div className="source-grid">
        <Section title="食品营养数据" sub={`已核对 · ${catalogMeta.count} 个历史条目`}>
          <span className="icon-tile sage">
            <Database size={26} />
          </span>
          <h3>USDA FoodData Central</h3>
          <p className="readable">
            数据来自 USDA 的 SR Legacy 2018-04 历史库。每条食品保留 FDC 编号、英文原名、发布日期和每
            100 克的六项营养数据。中文名由有度整理或按术语表生成，未经 USDA
            官方认证或逐条专业审核。品种、部位等有歧义时，请展开食品详情核对原文。
          </p>
          <LinkOut href="https://fdc.nal.usda.gov/download-datasets/">官方数据下载页</LinkOut>
          <br />
          <LinkOut href="https://fdc.nal.usda.gov/api-guide/">CC0 许可说明</LinkOut>
          <button className="text-link block-link" onClick={() => go("food/foods")}>
            查看已收录食品
            <ArrowRight size={16} />
          </button>
        </Section>
        <Section
          title="中文食品补充来源"
          sub={`${tfdaMeta.count} 个食品条目 · ${tfdaMeta.checked} 下载快照`}
        >
          <h3>衛生福利部食品藥物管理署</h3>
          <p>
            食品營養成分資料集：保留官方中文原名、整合编号、原始样品描述及六项每 100
            克营养值。台湾地区样品不等同于大陆同名食品；缺失值保持缺失，未使用来源中的零克份量。取样年份如有，见原始名称。下载日期不代表重新检测日期。
          </p>
          <p>
            衛生福利部食品藥物管理署 2026 食品營養成分資料集（2026-11-12
            下载快照）。此開放資料依政府資料開放授權條款 (Open Government Data License)
            進行公眾釋出，使用者於遵守本條款各項規定之前提下，得利用之。
          </p>
          <LinkOut href="https://data.gov.tw/dataset/8543">官方数据集</LinkOut>
          <br />
          <LinkOut href="https://data.gov.tw/license">政府資料開放授權條款－第1版</LinkOut>
          <br />
          <LinkOut href="/data/tfda/manifest.json">数据来源与版本</LinkOut>
          <details>
            <summary>简繁检索提示</summary>
            <p>
              仅使用 OpenCC
              字符表生成检索提示，官方原名保持不变；检索匹配不代表已核对食材对应关系。OpenCC ©
              BYVoid 及贡献者，Apache-2.0。
            </p>
            <LinkOut href="/licenses/opencc-Apache-2.0.txt">OpenCC 许可</LinkOut>
          </details>
        </Section>
        {[
          ["包装食品", "packaged", packagedMeta],
          ["家常菜与小吃", "dishes", dishesMeta],
          ["国外常见菜品 · 美国", "fndds", fnddsMeta],
          ["国外常见菜品 · 日本", "mext", mextMeta],
        ].map(([title, directory, meta]) => (
          <Section
            key={directory}
            title={title}
            sub={`${meta.count} 个食品条目 · 列表中标“${meta.label}”`}
          >
            <h3>{meta.dataset}</h3>
            <p>
              {meta.organization} · {meta.version}
            </p>
            <p className="readable">{meta.verification}</p>
            <p className="readable">
              {meta.region}。{meta.identityNote}
            </p>
            {meta.attribution && <p>{meta.attribution}</p>}
            <LinkOut href={meta.sourceUrl}>查看原始来源</LinkOut>
            <br />
            <LinkOut href={meta.licenseUrl}>许可：{meta.license}</LinkOut>
            <br />
            <LinkOut href={`/data/${directory}/manifest.json`}>数据来源与版本</LinkOut>
          </Section>
        ))}
        <Section title="菜谱与营养计算" sub={`${recipes.length} 份自编配方`}>
          <span className="icon-tile beige">
            <ForkKnife size={26} />
          </span>
          <h3>营养值怎么算</h3>
          <p className="readable">
            菜谱由有度编写，未经专业营养审核。营养值按原料用量估算，未计烹调损耗、残油或成品含水量变化。成品图由
            AI 根据原配方生成。
          </p>
          <p className="readable">
            自建食品由你照包装营养标签填写，标明为本人录入，不混入上面的公共食品库。
          </p>
          <Note>修改菜谱后，已记录的餐食仍保留当时的营养数值。</Note>
        </Section>
        <Section title="动作说明与示范" sub="18 个动作条目 · 15 个连续动画">
          <span className="icon-tile sage">
            <Barbell size={26} />
          </span>
          <h3>Desk Break / NHS</h3>
          <p>动作动画基于 Desk Break（MIT 许可）制作，沿用原动作节奏。</p>
          <LinkOut href="/licenses/desk-break-MIT.txt">作者署名与完整 MIT 许可</LinkOut>
          <br />
          <LinkOut href="/motion/source.json">动画来源与版本</LinkOut>
          <p className="readable">
            动作要点根据公开说明整理，原始图文可在 NHS
            网站查看。训练模板中的动作、组数和时长仅供参考，请按个人情况调整。
          </p>
          <LinkOut href="https://www.nhs.uk/live-well/exercise/strength-exercises/">
            查看原始说明与图文
          </LinkOut>
        </Section>
        <Section title="个人记录与 AI" sub="本机保存 · 仅拍照和一句话记餐使用 AI 模型">
          <span className="icon-tile beige">
            <ShieldCheck size={26} />
          </span>
          <h3>哪些内容会发送给 AI</h3>
          <p className="readable">
            点「识别」后，电脑会将本次记餐的文字、照片、当前日期时间和公共食品与内置菜谱的候选名称发给页面标明的
            AI 服务。自建食品、我的配方和已做好的菜只在本机匹配。身体资料、报告和以往记录不会发送。
          </p>
          <p className="readable">
            AI 识别食物和份量，营养值取自食品库。你核对并确认后，餐食才会记入日记。
          </p>
          <button className="text-link" onClick={() => go("assistant")}>
            打开 AI 助手
            <ArrowRight size={16} />
          </button>
        </Section>
      </div>
    </>
  );
}
