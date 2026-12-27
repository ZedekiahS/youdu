import React from "react";
import { ArrowLeft, ArrowRight } from "@phosphor-icons/react";
import { weeklyReport, weekStart, addDays } from "./weekly-report.js";
import { validDate } from "./validate-profile.js";
import { formatNutrientAmount, nutrientLabels } from "./nutrition-core.js";
import { foodById, TODAY } from "./model";
import { Section, Stat, Note, fmt } from "./ui";
import { ForkKnife, Barbell, Scales, Drop } from "@phosphor-icons/react";

export function WeeklyReport({ state, go, date }) {
  const start = weekStart(validDate(date) && date <= TODAY ? date : TODAY);
  const changeWeek = (days) => go("progress/week/" + addDays(start, days), undefined, true);
  const { week: w, previous: prev, notes } = weeklyReport(state, start, TODAY, foodById);
  const current = start === weekStart(TODAY);
  const previousEnergy =
    w.kcal.value == null || prev.kcal.value == null
      ? "上周无可比数据"
      : `上周 ${formatNutrientAmount("kcal", prev.kcal.value, prev.kcal.lowerBound)} 千卡`;
  return (
    <>
      <div className="week-controls report-week">
        <button className="icon-btn" aria-label="上一周" onClick={() => changeWeek(-7)}>
          <ArrowLeft size={18} />
        </button>
        <div aria-live="polite">
          <strong>
            {w.start.slice(5)} 至 {w.end.slice(5)}
          </strong>
          <small>
            {w.start.slice(0, 4)} 年{current ? " · 本周截至今天" : ""}
          </small>
        </div>
        <button
          className="icon-btn"
          aria-label="下一周"
          disabled={current}
          onClick={() => changeWeek(7)}
        >
          <ArrowRight size={18} />
        </button>
      </div>
      <div className="stat-grid week-stats">
        <Stat
          label="平均已记录热量"
          value={
            w.kcal.value == null
              ? null
              : formatNutrientAmount("kcal", w.kcal.value, w.kcal.lowerBound)
          }
          unit="千卡/天"
          empty={w.recordedDays ? "热量缺失" : w.pendingDays ? "待核对" : "暂无记录"}
          sub={`${w.kcal.days}/${w.daysElapsed} 天有数据${w.pendingDays ? ` · ${w.pendingDays} 天有待核对饮食` : ""} · ${previousEnergy}`}
          icon={ForkKnife}
        />
        <Stat
          label="活动"
          value={w.minutes}
          unit="分钟"
          sub={`${w.workouts} 次${w.plannedWorkouts ? ` · 计划完成 ${w.plannedDone}/${w.plannedWorkouts}` : ""} · 上周 ${fmt(prev.minutes)} 分钟`}
          icon={Barbell}
          color="sage"
        />
        <Stat
          label="体重变化"
          value={
            w.weightDays >= 2
              ? (w.weightLast.value > w.weightFirst.value ? "+" : "") +
                fmt(w.weightLast.value - w.weightFirst.value, 1)
              : null
          }
          unit="千克"
          empty={w.weightLast ? "仅一次测量" : "本周未测量"}
          sub={
            w.weightLast
              ? `实测 ${w.weightDays} 天 · 最近 ${fmt(w.weightLast.value, 1)} 千克（${w.weightLast.date.slice(5)}）`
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
        className="week-summary"
        title="这一周的记录小结"
        action={
          <button className="text-link" onClick={() => go("food/diary/" + w.start)}>
            查看这周的饮食日记
            <ArrowRight size={16} />
          </button>
        }
        helpTitle="周报如何生成"
        help="每项营养只按该项有数据的天数计算日均。当天部分食材缺值时，计入其余食材的已知营养量，以 ≥ 标出下限。每日按当天最后设定的目标对照，未设目标的日子不参与比较。周报不会自动调整目标或计划。"
      >
        {w.pendingDays > 0 && (
          <div className="chips">
            <span className="muted">待核对饮食</span>
            {w.pendingDates.map((day) => (
              <button
                key={day}
                aria-label={day + " 待核对饮食"}
                onClick={() => go("food/diary/" + day)}
              >
                {day.slice(5)}
              </button>
            ))}
          </div>
        )}
        {w.recordedDays > 0 && (
          <div className="week-averages">
            {["protein", "fiber", "sodium"].map((key) => {
              const { value, days, lowerBound } = w[key];
              return (
                <p key={key}>
                  <span>{nutrientLabels[key]}日均</span>{" "}
                  <strong>
                    {formatNutrientAmount(key, value, lowerBound)}
                    {value != null && (key === "sodium" ? " 毫克" : " 克")}
                  </strong>
                  <small>
                    （{days}/{w.recordedDays} 天有数据）
                  </small>
                </p>
              );
            })}
          </div>
        )}
        {notes.length ? (
          <ul className="report-notes">
            {notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        ) : w.recordedDays === 0 ? (
          <p className="muted">这一周还没有可汇总的记录。</p>
        ) : null}
        {w.moods.length > 0 && <p className="muted">状态记录：{w.moods.join("、")}</p>}
      </Section>
      {!w.kcalReference && w.recordedDays > 0 && (
        <Note>有饮食记录的日子未设热量参考值，未统计热量达标天数。</Note>
      )}
      {current && !state.profile.kcal && (
        <Note>在“目标与计划”设定每日热量参考值后，周报从设定当天开始对照。</Note>
      )}
    </>
  );
}
