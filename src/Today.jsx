import React, { useId, useState, useSyncExternalStore } from "react";
import {
  ArrowRight,
  Barbell,
  CalendarBlank,
  CalendarPlus,
  CaretRight,
  ChartLine,
  CheckCircle,
  Clock,
  ForkKnife,
  Plus,
  Smiley,
  SmileyMeh,
  SmileyWink,
  SunHorizon,
  MoonStars,
} from "@phosphor-icons/react";
import { TODAY, weekDates, recipeById, totals } from "./model";
import { subscribeMinute } from "./day-clock";
import { recipeAmounts } from "./preparation-state";
import { planMealContext, planStatus } from "./plan-state";
import { backupDue } from "./backup-reminder";
import { PendingNotice } from "./PendingFood";
import { pendingInRange } from "./pending-food";
import { TodayReminder } from "./PlanControls";
import { TargetBars } from "./TargetBars";
import { nutrientReading, perServing } from "./nutrition-core";
import { Btn, Section, Note, Nutri, fmt } from "./ui";

const currentHour = () => new Date().getHours();

function Welcome({ state, go, open }) {
  const hour = useSyncExternalStore(subscribeMinute, currentHour);
  const greeting =
    hour < 5 || hour >= 18 ? "晚上好" : hour < 12 ? "早上好" : hour < 14 ? "中午好" : "下午好";
  const Icon = greeting === "晚上好" ? MoonStars : SunHorizon;
  const name = state.profile.name;
  const date = new Date(TODAY + "T12:00:00");
  return (
    <section className="welcome" aria-label="今日总览">
      <div className="welcome-date">
        <CalendarBlank size={17} />
        <time dateTime={TODAY}>
          {date.toLocaleDateString("zh-CN", { dateStyle: "long" })}
          {"　"}
          {date.toLocaleDateString("zh-CN", { weekday: "long" })}
        </time>
        {state.demo && (
          <button
            className="demo-switch"
            aria-label="示例档案，换成我的资料"
            onClick={() => go("settings")}
          >
            示例档案 <CaretRight size={12} />
          </button>
        )}
      </div>
      <h1>
        {greeting}
        {name && name !== "我的档案" && (
          <>
            ，<span title={name}>{name}</span>
          </>
        )}
        <Icon className="greeting-mark" weight="duotone" aria-hidden="true" />
      </h1>
      <div className="welcome-actions">
        <Btn onClick={() => open("quick")}>
          <Plus size={19} weight="bold" />
          快捷记录
        </Btn>
        <Btn kind="secondary" onClick={() => go("progress/week")}>
          <ChartLine size={19} />
          查看周报
        </Btn>
      </div>
    </section>
  );
}

function Metric({ label, art, value, unit, detail, action, onClick }) {
  const id = useId();
  return (
    <button
      className={`day-metric ${art}`}
      aria-label={action}
      aria-describedby={`${id}-value ${id}-detail`}
      onClick={onClick}
    >
      <span className="metric-name">
        {label}
        <Plus size={17} weight="bold" />
      </span>
      <span className="metric-amount" id={id + "-value"}>
        <strong>{value}</strong> <span>{unit}</span>
      </span>
      <span className="metric-detail" id={id + "-detail"}>
        {detail}
      </span>
    </button>
  );
}

function DailyMetrics({ state, go, open, intake, mealCount, pendingCount }) {
  const { profile } = state;
  const last = state.weights.at(-1);
  const activities = state.workouts.filter((w) => w.date === TODAY);
  const remaining = profile.kcal && intake.kcal != null ? profile.kcal - intake.kcal : null;
  let intakeDetail = mealCount ? `已记录 ${mealCount} 条饮食` : "记录第一餐";
  if (pendingCount) {
    intakeDetail = `${pendingCount} 条饮食待核对`;
  } else if (mealCount && remaining != null) {
    intakeDetail =
      (remaining >= 0 ? "还可摄入约 " : "已超出约 ") + fmt(Math.abs(remaining)) + " 千卡";
  }
  return (
    <section className="day-metrics" aria-label="今日记录">
      <Metric
        art="citrus"
        label="已记录热量"
        value={pendingCount && !mealCount ? "—" : nutrientReading(intake, "kcal").text}
        unit="千卡"
        action="记录饮食"
        onClick={() => go(pendingCount ? "food/diary" : "food/foods")}
        detail={intakeDetail}
      />
      <Metric
        art="trainer"
        label="活动时长"
        value={fmt(activities.reduce((sum, w) => sum + w.duration, 0))}
        unit="分钟"
        action="记录活动"
        onClick={() => open("activity")}
        detail={activities.length ? `今天已记录 ${activities.length} 次` : "今日暂无记录"}
      />
      <Metric
        art="glass"
        label="饮水量"
        value={state.water[TODAY] || 0}
        unit={
          <>
            毫升<span className="recorded">已记录</span>
          </>
        }
        action="记录饮水"
        onClick={() => open("water")}
        detail="添加或更正饮水量"
      />
      <Metric
        art="scale"
        label="最近体重"
        value={last ? fmt(last.value, 1) : "—"}
        unit="千克"
        action="添加体重测量"
        onClick={() => open("weight")}
        detail={last ? last.date : "记录第一次测量"}
      />
    </section>
  );
}

function Agenda({ state, go, open }) {
  const [selected, select] = useState(TODAY);
  const [expanded, setExpanded] = useState(false);
  const time = useSyncExternalStore(subscribeMinute, () => new Date().toTimeString().slice(0, 5));
  const planRoute = "plan/" + selected;
  const priority = (plan) => {
    if (plan.done || plan.skipped) return 2;
    return selected === TODAY && plan.time < time ? 1 : 0;
  };
  const plans = state.plans
    .filter((p) => p.date === selected)
    .sort((a, b) => priority(a) - priority(b) || a.time.localeCompare(b.time));
  const limit = 3;
  return (
    <Section
      className="agenda"
      title="本周安排"
      action={
        <button className="text-link" onClick={() => go(planRoute)}>
          全部计划 <CaretRight size={15} />
        </button>
      }
    >
      <div className="agenda-week">
        {weekDates(TODAY).map((date, i) => {
          const hasPlan = state.plans.some((p) => p.date === date);
          return (
            <button
              key={date}
              className={hasPlan ? "scheduled" : ""}
              aria-label={date + (date === TODAY ? "，今天" : "") + (hasPlan ? "，有安排" : "")}
              aria-pressed={selected === date}
              onClick={() => {
                select(date);
                setExpanded(false);
              }}
            >
              <span>{date === TODAY ? "今天" : "周" + "一二三四五六日"[i]}</span>
              <strong>{Number(date.slice(-2))}</strong>
            </button>
          );
        })}
      </div>
      {(expanded ? plans : plans.slice(0, limit)).map((p) => {
        const Icon = p.done
          ? CheckCircle
          : p.type === "workout"
            ? Barbell
            : p.type === "meal"
              ? ForkKnife
              : Clock;
        return (
          <button
            className="agenda-entry"
            key={p.id}
            onClick={() =>
              go(
                p.type === "workout"
                  ? "workout-plan/" + p.id
                  : p.type === "meal" && p.ref
                    ? "recipe/" + p.ref
                    : planRoute,
                planMealContext(p),
              )
            }
          >
            <time>{p.time}</time>
            <Icon size={19} />
            <span>
              <strong>{p.title}</strong>
              <small>{planStatus(p)}</small>
            </span>
            <CaretRight size={16} />
          </button>
        );
      })}
      {plans.length > limit && (
        <button
          className="text-link"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? "收起其余安排" : `展开其余 ${plans.length - limit} 项`}
        </button>
      )}
      {!plans.length && (
        <p className="free-day">{selected === TODAY ? "今天" : "这一天"}还没有安排</p>
      )}
      <button className="agenda-add" onClick={() => open("plan", { date: selected })}>
        <CalendarPlus size={18} />
        {selected === TODAY
          ? "添加今天的安排"
          : `添加 ${Number(selected.slice(5, 7))} 月 ${Number(selected.slice(-2))} 日的安排`}
      </button>
    </Section>
  );
}

function Inspiration({ state, go }) {
  return (
    <Section
      className="inspiration"
      title="菜谱灵感"
      action={
        <button className="text-link" onClick={() => go("food/recipes")}>
          更多菜谱 <CaretRight size={15} />
        </button>
      }
    >
      <div className="daily-recipes">
        {["tomato-eggs", "shrimp-egg-fried-rice"].map((id) => {
          const recipe = recipeById[id];
          const draft = state.recipeDrafts?.[id] || recipe;
          const portion = perServing(totals(recipeAmounts(recipe, draft)), draft.servings);
          return (
            <button key={id} onClick={() => go("recipe/" + id)}>
              <img src={recipe.image} alt={recipe.name + "，AI 生成示意图"} />
              <strong>{recipe.name}</strong>
              <small>
                <Clock size={15} />
                {recipe.time} 分钟 <span>·</span> {nutrientReading(portion, "kcal").text} 千卡/份
              </small>
            </button>
          );
        })}
      </div>
    </Section>
  );
}

export function Today({ state, go, open, update }) {
  const meals = state.meals.filter((m) => m.date === TODAY);
  const pending = pendingInRange(state, TODAY);
  const intake = totals(meals.flatMap((m) => m.items));
  return (
    <div className="today-view">
      <Welcome state={state} go={go} open={open} />
      <TodayReminder state={state} go={go} update={update} />
      <PendingNotice state={state} />
      {backupDue(state, TODAY) && (
        <Note tone="warning">
          {state.lastBackupAt ? "距离上次导出备份已超过两周。" : "这个档案还没有导出过备份。"}
          记录只保存在此浏览器，可能被系统清除。
          <button className="text-link" onClick={() => go("settings")}>
            去导出备份
          </button>
        </Note>
      )}
      <DailyMetrics
        state={state}
        go={go}
        open={open}
        intake={intake}
        mealCount={meals.length}
        pendingCount={pending.length}
      />
      <div className="today-columns">
        <Agenda key={TODAY} state={state} go={go} open={open} />
        <Inspiration state={state} go={go} />
        <Section
          className="today-diary"
          title="今日饮食"
          action={
            <button className="text-link" onClick={() => go("food/diary")}>
              饮食日记 <CaretRight size={15} />
            </button>
          }
        >
          {meals.length ? (
            <>
              <Nutri value={intake} />
              <TargetBars profile={state.profile} value={intake} onSet={() => open("goal")} />
            </>
          ) : pending.length ? (
            <p className="free-day">核对食品和份量后，这里会显示今天的营养摄入。</p>
          ) : (
            <p className="free-day">记录第一餐后，这里会显示今天的营养摄入。</p>
          )}
          <div className="meal-mini">
            {pending.map((m) => (
              <button key={m.id} onClick={() => go("food/diary")}>
                <span className="pill">{m.meal}</span>
                <span>{m.title}</span>
                <strong>待核对</strong>
              </button>
            ))}
            {meals.slice(-2).map((m) => (
              <button key={m.id} onClick={() => open("editMeal", { entry: m })}>
                <span className="pill">{m.meal}</span>
                <span>{m.title}</span>
                <strong>
                  {nutrientReading(totals(m.items), "kcal").text} <small>千卡</small>
                </strong>
              </button>
            ))}
          </div>
          <button className="add-inline" onClick={() => go("food/foods")}>
            <Plus />
            记录一餐
          </button>
        </Section>
        <Section className="today-mood" title="今天的状态">
          <div className="mood-options">
            {[
              [SmileyWink, "精力充沛"],
              [Smiley, "还不错"],
              [SmileyMeh, "有点累"],
            ].map(([Icon, x]) => (
              <button
                className={state.moods[TODAY] === x ? "selected" : ""}
                key={x}
                aria-pressed={state.moods[TODAY] === x}
                onClick={() =>
                  update((s) => {
                    s.moods[TODAY] = x;
                  })
                }
              >
                <Icon weight="duotone" size={30} />
                {x}
              </button>
            ))}
          </div>
          <button className="insight-link" onClick={() => open("goal")}>
            <span>当前目标 · {state.profile.goal}</span>调整目标 <ArrowRight size={16} />
          </button>
        </Section>
      </div>
    </div>
  );
}
