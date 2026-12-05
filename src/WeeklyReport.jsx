import React, { useState } from "react";
import { ArrowLeft, ArrowRight } from "@phosphor-icons/react";
import { weeklyReport, weekStart, addDays } from "./weekly-report.js";
import { foodById, TODAY } from "./model";
import { Section, Stat, Note, fmt } from "./ui";
import { ForkKnife, Barbell, Scales, Drop } from "@phosphor-icons/react";

const change = (now, before, digits = 0, unit = "") =>
  now == null || before == null ? "上周无可比数据" : `上周 ${fmt(before, digits)}${unit}`;

export function WeeklyReport({ state, go }) {
  const [start, setStart] = useState(() => weekStart(TODAY));
  const { week: w, previous: prev, notes } = weeklyReport(state, start, TODAY, foodById);
  const current = start === weekStart(TODAY);
  return (
    <>
      <div className="week-controls report-week">
        <button
          className="icon-btn"
          aria-label="上一周"
          onClick={() => setStart(addDays(start, -7))}
        >
          <ArrowLeft size={18} />
        </button>
        <strong>
          {w.start.slice(5)} 至 {w.end.slice(5)}
          {current ? "（本周，截至今天）" : ""}
        </strong>
        <button
          className="icon-btn"
          aria-label="下一周"
          disabled={current}
          onClick={() => setStart(addDays(start, 7))}
        >
          <ArrowRight size={18} />
        </button>
      </div>
      <div className="stat-grid">
        <Stat
          label="平均已记录热量"
          value={w.kcal.value == null ? null : fmt(w.kcal.value)}
          unit="千卡/天"
          empty="暂无记录"
          sub={`${w.recordedDays}/${w.daysElapsed} 天可计算${w.pendingOnlyDays ? `（另有 ${w.pendingOnlyDays} 天待核对）` : ""} · ${change(w.kcal.value, prev.kcal.value, 0, " 千卡")}`}
          icon={ForkKnife}
        />
        <Stat
          label="活动"
          value={w.minutes}
          unit="分钟"
          sub={`${w.workouts} 次${w.plannedWorkouts ? ` · 计划完成 ${w.plannedDone}/${w.plannedWorkouts}` : ""} · ${change(w.minutes, prev.minutes, 0, " 分钟")}`}
          icon={Barbell}
          color="sage"
        />
        <Stat
          label="体重变化"
          value={
            w.weightFirst && w.weightLast && w.weightFirst !== w.weightLast
              ? (w.weightLast.value >= w.weightFirst.value ? "+" : "") +
                fmt(w.weightLast.value - w.weightFirst.value, 1)
              : null
          }
          unit="千克"
          empty={w.weightLast ? "仅一次测量" : "本周未测量"}
          sub={
            w.weightLast
              ? `最近 ${fmt(w.weightLast.value, 1)} 千克（${w.weightLast.date.slice(5)}）`
              : "测量两次以上才计算变化"
          }
          icon={Scales}
        />
        <Stat
          label="平均饮水"
          value={w.waterAvg == null ? null : fmt(w.waterAvg)}
          unit="毫升/天"
          empty="未记录"
          sub={`${w.waterDays} 天有记录`}
          icon={Drop}
        />
      </div>
      <Section
        title="这一周的记录小结"
        helpTitle="周报如何生成"
        help="只根据这一周保存的记录做加总和平均，没有记录的日子不算作零。不是 AI 健康评估，也不会据此自动修改目标或计划。"
      >
        {notes.length ? (
          <ul className="report-notes">
            {notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        ) : (
          <p className="muted">这一周还没有可汇总的记录。</p>
        )}
        {w.protein.value != null && (
          <p className="muted">
            有记录日平均：蛋白质 {fmt(w.protein.value, 1)} 克 · 膳食纤维{" "}
            {w.fiber.value == null ? "未计完整" : fmt(w.fiber.value, 1) + " 克"} · 钠{" "}
            {w.sodium.value == null ? "未计完整" : fmt(w.sodium.value) + " 毫克"}
          </p>
        )}
        {w.moods.length > 0 && <p className="muted">状态记录：{w.moods.join("、")}</p>}
        <button className="text-link" onClick={() => go("food/diary/" + w.start)}>
          查看这周的饮食日记
          <ArrowRight size={16} />
        </button>
      </Section>
      {!state.profile.kcal && <Note>在“目标与计划”设定每日热量参考值后，周报会对照参考值。</Note>}
    </>
  );
}
