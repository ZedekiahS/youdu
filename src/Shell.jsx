import { mealEntryRoute } from "./storage-core.js";
import { subscribeToday, todaySnapshot, refreshToday } from "./day-clock.js";
import { planStatus } from "./plan-state.js";
import { backupDue } from "./backup-reminder.js";
import { PendingNotice } from "./PendingFood";
import { TodayReminder } from "./PlanControls";
import { pauseSession } from "./follow-clock.js";
import { nav } from "./nav.js";
import { TargetBars } from "./TargetBars";
import React, { Suspense, lazy, useState, useEffect, useRef, useSyncExternalStore } from "react";
import {
  Leaf,
  House,
  ForkKnife,
  Barbell,
  Heartbeat,
  ChartLine,
  Sparkle,
  Gear,
  Plus,
  ArrowRight,
  CheckCircle,
  Drop,
  Scales,
  List,
} from "@phosphor-icons/react";
import { TODAY, STORE_KEY, loadState, totals, profileWriter } from "./model";
import { packState } from "./storage-core.js";
import { stampChanges } from "./sync-merge.js";
import { Btn, Section, Empty, Note, Stat, Nutri, fmt } from "./ui";
// Today is part of the first download; every other page and the dialogs load
// on first use and are fetched in the background once the first screen is up.
const loaders = {
  nutrition: () => import("./Nutrition"),
  trace: () => import("./NutritionTrace"),
  personal: () => import("./Personal"),
  movement: () => import("./Movement"),
  training: () => import("./Training"),
  assistant: () => import("./Assistant"),
  prepared: () => import("./Prepared"),
  details: () => import("./FoodDetails"),
  pages: () => import("./Pages"),
  dialogs: () => import("./dialogs"),
};
const later = (load, name) => lazy(() => load().then((m) => ({ default: m[name] })));
const Modal = later(loaders.dialogs, "Modal");
const screens = {
  meal: later(loaders.trace, "MealPage"),
  trace: later(loaders.trace, "NutrientTrace"),
  food: later(loaders.nutrition, "FoodPage"),
  recipe: later(loaders.nutrition, "RecipePage"),
  "food-detail": later(loaders.details, "FoodDetail"),
  cook: later(loaders.nutrition, "CookPage"),
  batch: later(loaders.prepared, "BatchPage"),
  workout: later(loaders.training, "WorkoutPage"),
  "workout-plan": later(loaders.training, "WorkoutPlanPage"),
  exercise: later(loaders.movement, "ExercisePage"),
  session: later(loaders.training, "SessionPage"),
  body: later(loaders.pages, "BodyPage"),
  plan: later(loaders.pages, "PlanPage"),
  progress: later(loaders.pages, "ProgressPage"),
  assistant: later(loaders.assistant, "AssistantPage"),
  family: later(loaders.personal, "FamilyPage"),
  settings: later(loaders.personal, "SettingsPage"),
  sources: later(loaders.pages, "SourcesPage"),
};
const loading = (
  <p role="status" className="muted">
    正在载入…
  </p>
);
export { nav };
const parse = () => location.hash.replace(/^#\/?/, "").split("/").filter(Boolean);
export function App() {
  useSyncExternalStore(subscribeToday, todaySnapshot);
  const [state, commitState] = useState(() => loadState(parse())),
    [route, setRoute] = useState(parse),
    [modal, setModal] = useState(null),
    [toast, setToast] = useState(""),
    [storageError, setStorageError] = useState(false);
  const timer = useRef();
  const notify = (text) => {
    setToast(text);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setToast(""), 3800);
  };
  const stateRef = useRef(state),
    stored = useRef(null),
    revision = useRef(0),
    ready = useRef(null);
  const [access, setAccess] = useState("opening"),
    [edition, setEdition] = useState(0);
  const token = profileWriter.token;
  function save(value, owner) {
    if (!owner || owner !== profileWriter.token || owner !== ready.current) {
      notify("当前页面未取得编辑权，本次更改未保存");
      return false;
    }
    const next = typeof value === "function" ? value(stateRef.current) : value;
    if (next.loadError) return false;
    try {
      if (localStorage.getItem(STORE_KEY) !== stored.current) {
        setAccess("conflict");
        notify("资料已在其他页面更新，本次更改未保存");
        return false;
      }
      // Stamp what changed, so LAN sync can tell the newer side (sync-merge.js).
      stampChanges(stateRef.current, next);
      // Packed form keeps each food snapshot once (see packState).
      if (packState(next) !== stored.current) {
        const number = revision.current + 1;
        next.localSaveRevision = number;
        const raw = packState(next);
        profileWriter.persist(number, () => localStorage.setItem(STORE_KEY, raw));
        stored.current = raw;
        revision.current = number;
      }
      setStorageError(false);
    } catch {
      setStorageError(true);
      return false;
    }
    stateRef.current = next;
    commitState(next);
    return true;
  }
  function change(fn, owner) {
    try {
      const next = structuredClone(stateRef.current);
      fn(next);
      return save(next, owner);
    } catch (e) {
      notify(e.message || "未能更改记录，原记录保持不变");
      return false;
    }
  }
  const update = (fn) => change(fn, token),
    setState = (value) => save(value, token);
  function reload() {
    let raw;
    try {
      raw = localStorage.getItem(STORE_KEY);
    } catch {
      setAccess("unavailable");
      return;
    }
    const next = loadState(parse(), raw);
    const number = Number.isSafeInteger(next.localSaveRevision) ? next.localSaveRevision : 0;
    if (!profileWriter.acceptRevision(next.loadError ? profileWriter.minimumRevision : number)) {
      ready.current = null;
      setAccess("syncing");
      return;
    }
    revision.current = number;
    ready.current = profileWriter.token;
    stored.current = raw;
    stateRef.current = next;
    commitState(next);
    setModal(null);
    setEdition((n) => n + 1);
    setAccess("editing");
    if (!next.loadError) {
      if (next.activeWorkout && (parse()[0] !== "session" || document.hidden))
        pauseSession(next.activeWorkout);
      save(next, profileWriter.token);
    }
  }
  const takeOver = () => {
    if (access === "syncing") location.reload();
    else if (profileWriter.token) reload();
    else profileWriter.acquire();
  };
  const go = (path, context) => {
    refreshToday();
    if (
      (context ||
        ((path === "food/foods" || path === "food") && stateRef.current.recordContext && token)) &&
      !update((s) => {
        if (context) s.recordContext = context;
        else delete s.recordContext;
      })
    )
      return;
    location.hash = "/" + path;
  };
  const open = (type, props = {}) => {
    refreshToday();
    setModal({ type, ...props });
  };
  useEffect(() => {
    const cb = () => {
      const next = parse();
      if (profileWriter.token && !mealEntryRoute(next) && stateRef.current.recordContext)
        change((s) => {
          delete s.recordContext;
        }, profileWriter.token);
      setRoute(next);
      setModal(null);
      window.scrollTo(0, 0);
    };
    window.addEventListener("hashchange", cb);
    return () => window.removeEventListener("hashchange", cb);
  }, []);
  useEffect(() => {
    const start = () =>
      profileWriter.start((status) => {
        if (status === "editing") reload();
        else setAccess(status);
      });
    const pause = () => {
      if (profileWriter.token && stateRef.current.activeWorkout) {
        window.speechSynthesis?.cancel();
        change((s) => pauseSession(s.activeWorkout), profileWriter.token);
      }
    };
    const hide = () => {
      if (document.hidden) pause();
    };
    const leave = () => {
      pause();
      profileWriter.stop();
    };
    const resume = (e) => {
      if (e.persisted) start();
    };
    const external = (e) => {
      if (e.storageArea !== localStorage || (e.key && e.key !== STORE_KEY) || !profileWriter.token)
        return;
      if (ready.current !== profileWriter.token) reload();
      else if (localStorage.getItem(STORE_KEY) !== stored.current) setAccess("conflict");
    };
    start();
    window.addEventListener("storage", external);
    window.addEventListener("pagehide", leave);
    window.addEventListener("pageshow", resume);
    document.addEventListener("visibilitychange", hide);
    return () => {
      profileWriter.stop();
      window.removeEventListener("storage", external);
      window.removeEventListener("pagehide", leave);
      window.removeEventListener("pageshow", resume);
      document.removeEventListener("visibilitychange", hide);
    };
  }, []);
  useEffect(() => {
    document.title = "有度 · 私人试用版";
    // Ask the browser not to evict local records (needs https or localhost).
    navigator.storage?.persist?.().catch(() => {});
    // Fetch the other pages while the phone is idle, so later taps (and offline use) do not wait.
    const warm = () => Object.values(loaders).forEach((load) => load().catch(() => {}));
    const idle = window.requestIdleCallback
      ? window.requestIdleCallback(warm, { timeout: 4000 })
      : setTimeout(warm, 2000);
    return () => (window.cancelIdleCallback || clearTimeout)(idle);
  }, []);
  useEffect(() => {
    setModal(null);
  }, [state.profileId]);
  const page = route[0] || "today";
  const active = ["recipe", "food-detail", "cook", "batch", "meal", "trace"].includes(page)
    ? "food"
    : ["exercise", "session", "workout-plan"].includes(page)
      ? "workout"
      : page;
  const title = nav.find((n) => n[0] === active)?.[1] || "资料与来源";
  useEffect(() => {
    if (
      token &&
      page !== "session" &&
      stateRef.current.activeWorkout &&
      !stateRef.current.activeWorkout.pausedAt
    )
      update((s) => pauseSession(s.activeWorkout));
  }, [page]);
  const accessNote =
    access === "editing" ? null : (
      <Note tone="warning">
        {access === "opening"
          ? "正在读取本机档案…"
          : access === "syncing"
            ? "正在等候本页收到最新保存的资料。"
            : access === "waiting"
              ? "正在等待另一页面完成保存并交接编辑权。"
              : access === "unavailable"
                ? "无法取得本机存储的编辑权，请检查浏览器存储权限。"
                : access === "conflict"
                  ? "资料已在其他页面更新。"
                  : "另一页面拥有编辑权。"}
        {!["opening", "waiting"].includes(access) && (
          <>
            {" "}
            本页可继续查看，重新载入会清空未保存的表单。{" "}
            <button type="button" className="text-link" onClick={takeOver}>
              载入最新资料并在此编辑
            </button>
          </>
        )}
      </Note>
    );
  const common = {
    accessNote,
    state,
    update,
    setState,
    getState: () => stateRef.current,
    go,
    open,
    notify,
    route,
  };
  const Screen = page === "today" ? Today : screens[page];
  return (
    <div className="app">
      <a
        className="skip-content"
        href="#main-content"
        onClick={(e) => {
          e.preventDefault();
          document.getElementById("main-content")?.focus();
        }}
      >
        跳至主要内容
      </a>
      <aside className="sidebar">
        <button className="brand" onClick={() => go("today")} aria-label="有度首页">
          <span className="brand-symbol">
            <Leaf size={28} weight="fill" />
          </span>
          <span>
            有度<small>每一天，刚刚好</small>
          </span>
        </button>
        <div className="nav-caption">我的健康空间</div>
        <nav>
          {nav.map(([id, name, Icon]) => (
            <a
              key={id}
              href={"#/" + id}
              aria-label={name}
              aria-current={active === id ? "page" : undefined}
              className={active === id ? "active" : ""}
            >
              <Icon size={22} weight={active === id ? "fill" : "regular"} />
              <span>{name}</span>
              {id === "assistant" && <span className="mini-badge">演示</span>}
            </a>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <button className="profile-btn" onClick={() => go("settings")}>
            <span className="avatar">{state.profile.name.slice(0, 1)}</span>
            <span>
              {state.profile.name}
              <small>{state.demo ? "演示档案" : "本机个人档案"}</small>
            </span>
            <Gear size={19} />
          </button>
        </div>
      </aside>
      <div className="main-shell">
        <header className="topbar">
          <div className="breadcrumbs">
            <span>我的空间</span>
            <span>/</span>
            <strong>{title}</strong>
          </div>
          <div className="mobile-brand">
            <Leaf weight="fill" />
            有度
          </div>
          <div className="header-right">
            <button className="icon-btn" aria-label="打开 AI 助手" onClick={() => go("assistant")}>
              <Sparkle size={22} />
            </button>
            <span className="local-status">
              <span />
              本地试用版
            </span>
            <button className="icon-btn" aria-label="查看所有模块" onClick={() => open("modules")}>
              <List size={22} />
            </button>
          </div>
        </header>
        <main className="main" id="main-content" tabIndex={-1}>
          {state.demo && (
            <div className="prototype-strip">
              <span>
                {state.demo
                  ? "正在体验示例档案，以下不是你的实际身体数据。"
                  : "个人记录仅保存在当前浏览器。"}
              </span>
              <button onClick={() => go("settings")}>
                {state.demo ? "换成我的资料" : "管理数据"}
                <ArrowRight size={14} />
              </button>
            </div>
          )}
          {!modal && accessNote}
          {state.loadError && (
            <Note tone="warning">
              {state.loadError}。已停止自动保存，请从备份恢复，原存储未改写。
            </Note>
          )}
          {storageError && (
            <Note tone="warning">浏览器存储已满或不可用，本次更改未持久保存，请导出备份。</Note>
          )}
          {Screen ? (
            <Suspense fallback={loading}>
              <Screen key={edition + ":" + state.profileId + route.join("/")} {...common} />
            </Suspense>
          ) : (
            <Empty title="页面不存在" action={<Btn onClick={() => go("today")}>回到今日</Btn>} />
          )}
          <footer className="page-footer">
            <span>有度 · 私人试用版</span>
            <button onClick={() => go("sources")}>
              数据与内容来源
              <ArrowRight size={13} />
            </button>
          </footer>
        </main>
      </div>
      <nav className="bottom-nav">
        {[
          ["today", "今日", House],
          ["food", "饮食", ForkKnife],
          ["workout", "运动", Barbell],
          ["body", "身体", Heartbeat],
          ["settings", "我的", Gear],
        ].map(([id, name, Icon]) => (
          <a
            href={"#/" + id}
            aria-current={active === id ? "page" : undefined}
            className={active === id ? "active" : ""}
            key={id}
          >
            <Icon size={22} weight={active === id ? "fill" : "regular"} />
            <span>{name}</span>
          </a>
        ))}
      </nav>
      {modal && (
        <Suspense fallback={null}>
          <Modal modal={modal} {...common} close={() => setModal(null)} />
        </Suspense>
      )}{" "}
      {!!toast && (
        <div role="status" className="toast">
          <CheckCircle size={19} weight="fill" />
          {toast}
        </div>
      )}
    </div>
  );
}
function Today({ state, go, open, update }) {
  const meals = state.meals.filter((m) => m.date === TODAY),
    n = totals(meals.flatMap((m) => m.items));
  const workouts = state.workouts.filter((w) => w.date === TODAY),
    last = state.weights.at(-1);
  return (
    <>
      <div className="page-heading">
        <div>
          <p className="page-date">{TODAY}</p>
          <h1>
            把今天，过得有度<span className="title-dot">。</span>
          </h1>
        </div>
        <Btn kind="secondary" onClick={() => open("quick")}>
          <Plus size={19} />
          快捷记录
        </Btn>
      </div>
      <TodayReminder state={state} go={go} />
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
      <p className="current-goal">
        当前目标：{state.profile.goal} · {state.profile.name}
      </p>
      <div className="stat-grid">
        <Stat
          label="今日已记录摄入"
          value={fmt(n.kcal)}
          unit={state.profile.kcal ? `/ ${fmt(state.profile.kcal)} 千卡` : "千卡"}
          sub={
            state.profile.kcal && n.kcal != null
              ? n.kcal <= state.profile.kcal
                ? `还可摄入约 ${fmt(state.profile.kcal - n.kcal)} 千卡 · 按已记录的 ${meals.length} 条`
                : `已超出参考值 ${fmt(n.kcal - state.profile.kcal)} 千卡 · 按已记录的 ${meals.length} 条`
              : `${meals.length} 条记录 · 记录可能不完整`
          }
          icon={ForkKnife}
        />
        <Stat
          label="今日活动"
          value={workouts.reduce((a, w) => a + w.duration, 0)}
          unit="分钟"
          sub={workouts.length ? `${workouts.length} 次活动已记录` : "给自己留一点活动时间"}
          icon={Barbell}
          color="sage"
        />
        <Stat
          label="最近一次体重"
          value={last ? fmt(last.value, 1) : "—"}
          unit="千克"
          sub={last ? `${last.date} · ${last.source}` : "开始记录，慢慢看见变化"}
          icon={Scales}
        />
      </div>
      <div className="dashboard-grid today-agenda">
        <Section
          title="今天的安排"
          action={
            <button className="text-link" onClick={() => go("plan")}>
              全部
              <ArrowRight size={15} />
            </button>
          }
        >
          <div className="timeline">
            {state.plans
              .filter((p) => p.date === TODAY)
              .slice(0, 3)
              .map((p) => (
                <div className="timeline-item" key={p.id}>
                  <span className="timeline-time">{p.time}</span>
                  <div>
                    <strong>{p.title}</strong>
                    <p>{planStatus(p)}</p>
                  </div>
                  <button
                    className="circle-btn"
                    aria-label={`打开${p.title}`}
                    onClick={() =>
                      go(
                        p.ref
                          ? "recipe/" + p.ref
                          : p.type === "workout"
                            ? "workout-plan/" + p.id
                            : "plan",
                      )
                    }
                  >
                    <ArrowRight size={17} />
                  </button>
                </div>
              ))}
          </div>
          <button className="add-inline" onClick={() => open("plan")}>
            <Plus />
            添加今天的安排
          </button>
        </Section>
        <section className="feature-meal">
          <div className="feature-copy">
            <h2>
              一份家常，
              <br />
              一份刚刚好。
            </h2>
            <Btn onClick={() => go("recipe/tomato-eggs")}>
              看看这道菜
              <ArrowRight size={17} />
            </Btn>
          </div>
          <img src="/images/tomato-eggs.png" alt="番茄炒蛋，AI 生成示意图" />
          <span className="image-caption">番茄炒蛋 · 示例配方</span>
        </section>
      </div>
      <div className="dashboard-lower">
        <Section
          title="今天的饮食"
          sub="仅含已记录的食物"
          action={
            <button className="text-link" onClick={() => go("food/diary")}>
              饮食日记
              <ArrowRight size={15} />
            </button>
          }
        >
          <Nutri value={n} />
          <TargetBars profile={state.profile} value={n} onSet={() => open("goal")} />
          <div className="meal-mini">
            {meals.length ? (
              meals.slice(-2).map((m) => (
                <button key={m.id} onClick={() => open("editMeal", { entry: m })}>
                  <span className="pill">{m.meal}</span>
                  <span>{m.title}</span>
                  <strong>
                    {fmt(totals(m.items).kcal)} <small>千卡</small>
                  </strong>
                </button>
              ))
            ) : (
              <p className="muted">还没有饮食记录。</p>
            )}
          </div>
          <button className="add-inline" onClick={() => go("food/foods")}>
            <Plus />
            记录一餐
          </button>
        </Section>
        <Section title="照顾自己的小事">
          <div className="water-row">
            <span className="icon-tile blue">
              <Drop size={26} />
            </span>
            <div>
              <strong>今天喝水了吗</strong>
              <p>{state.water[TODAY] || 0} 毫升已记录</p>
            </div>
            <button className="circle-btn" aria-label="记录饮水" onClick={() => open("water")}>
              <Plus size={19} />
            </button>
          </div>
          <div className="divider" />
          <p className="small-title">今天的状态</p>
          <div className="mood-options">
            {["精力充沛", "还不错", "有点累"].map((x) => (
              <button
                className={state.moods[TODAY] === x ? "selected" : ""}
                key={x}
                onClick={() =>
                  update((s) => {
                    s.moods[TODAY] = x;
                  })
                }
              >
                {x}
              </button>
            ))}
          </div>
          <button className="insight-link" onClick={() => go("progress/week")}>
            <ChartLine size={20} />
            <span>看看这一周的周报</span>
            <ArrowRight size={17} />
          </button>
        </Section>
      </div>
    </>
  );
}
