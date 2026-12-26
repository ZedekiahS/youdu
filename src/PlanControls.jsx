import { togglePlanSkipped } from "./plan-state.js";
import React, { useSyncExternalStore } from "react";
import { localDate, subscribeMinute } from "./day-clock.js";
import { Btn, Section } from "./ui";
import { RemoveRecord } from "./RecordRecovery";
export function PlanActions({ plan, state, open, update, notify }) {
  const locked =
    state.activeWorkout?.planId === plan.id || state.workouts.some((w) => w.planId === plan.id);
  return (
    <details className="plan-controls">
      <summary aria-label={"调整" + plan.title}>修改 / 跳过 / 删除</summary>
      <div className="workflow-actions">
        <Btn
          kind="secondary"
          disabled={locked || plan.done}
          onClick={() => open("editPlan", { entry: plan })}
        >
          修改内容或时间
        </Btn>
        <Btn
          kind="secondary"
          disabled={(locked || plan.done) && !plan.skipped}
          onClick={() =>
            update((s) => {
              const p = s.plans.find((p) => p.id === plan.id);
              togglePlanSkipped(p);
            })
          }
        >
          {plan.skipped ? "恢复安排" : "跳过这次安排"}
        </Btn>
        {!locked && <RemoveRecord kind="plans" record={plan} update={update} notify={notify} />}
      </div>
      {locked && <p>已经练过或正在练，这项安排要保留，不能修改或删除。</p>}
    </details>
  );
}
export function ReminderControls({ state, update }) {
  const cfg = state.settings;
  return (
    <div className="form">
      <div className="form-grid">
        <label>
          静默开始
          <input
            type="time"
            value={cfg.quietStart || "22:00"}
            onChange={(e) =>
              update((s) => {
                s.settings.quietStart = e.target.value;
              })
            }
          />
        </label>
        <label>
          静默结束
          <input
            type="time"
            value={cfg.quietEnd || "08:00"}
            onChange={(e) =>
              update((s) => {
                s.settings.quietEnd = e.target.value;
              })
            }
          />
        </label>
        <label>
          暂停至（含当天）
          <input
            type="date"
            value={cfg.pauseUntil || ""}
            onChange={(e) =>
              update((s) => {
                s.settings.pauseUntil = e.target.value;
              })
            }
          />
        </label>
        <label>
          提醒强度
          <select
            value={cfg.reminderStrength || "轻提醒"}
            onChange={(e) =>
              update((s) => {
                s.settings.reminderStrength = e.target.value;
              })
            }
          >
            <option>轻提醒</option>
            <option>醒目提示</option>
          </select>
        </label>
      </div>
      <p className="muted">仅应用内显示，不支持锁屏或后台系统通知。</p>
    </div>
  );
}
export function reminderDue(settings, now = new Date()) {
  const today = localDate(now);
  if (!settings.reminders || settings.pauseUntil >= today || settings.reminderSeen === today)
    return false;
  const time = now.toTimeString().slice(0, 5),
    start = settings.quietStart || "22:00",
    end = settings.quietEnd || "08:00";
  if (start < end ? time >= start && time < end : time >= start || time < end) return false;
  if (settings.reminderFrequency === "工作日" && [0, 6].includes(now.getDay())) return false;
  if (settings.reminderFrequency === "每周一次" && now.getDay() !== (settings.reminderWeekday ?? 1))
    return false;
  return time >= (settings.reminderTime || "19:00");
}
const skipClock = () => () => {};
export function TodayReminder({ state, go, update }) {
  const due = useSyncExternalStore(state.settings.reminders ? subscribeMinute : skipClock, () =>
    reminderDue(state.settings),
  );
  return due ? (
    <Section
      title="应用内提醒"
      sub="按你设置的时段显示"
      className={state.settings.reminderStrength === "醒目提示" ? "reminder-strong" : ""}
    >
      <p>看看今天的安排，补上还没记的。</p>
      <div className="workflow-actions">
        <Btn onClick={() => go("plan")}>查看今天安排</Btn>
        <Btn
          kind="secondary"
          onClick={() =>
            update((s) => {
              s.settings.reminderSeen = localDate();
            })
          }
        >
          知道了，今天不再提醒
        </Btn>
      </div>
    </Section>
  ) : null;
}
