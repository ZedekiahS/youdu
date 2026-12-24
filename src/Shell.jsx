import { mealEntryRoute } from "./storage-core.js";
import { subscribeToday, todaySnapshot, refreshToday } from "./day-clock.js";
import { Today } from "./Today";
import { pauseSession } from "./follow-clock.js";
import { nav } from "./nav.js";
import React, { Suspense, lazy, useState, useEffect, useRef, useSyncExternalStore } from "react";
import {
  Plant,
  House,
  ForkKnife,
  Barbell,
  Heartbeat,
  CaretRight,
  Sparkle,
  Gear,
  User,
  ArrowRight,
  CheckCircle,
  SquaresFour,
} from "@phosphor-icons/react";
import { STORE_KEY, loadState, profileWriter } from "./model";
import { packState } from "./storage-core.js";
import { stampChanges } from "./sync-merge.js";
import { Btn, Empty, Note } from "./ui";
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
  const modalTrigger = useRef(null);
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
  // `replace` updates the address of the current page without a new history entry.
  const go = (path, context, replace = false) => {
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
    if (replace) location.replace("#/" + path);
    else location.hash = "/" + path;
  };
  const open = (type, props = {}) => {
    refreshToday();
    if (!modal) {
      modalTrigger.current = document.activeElement;
      modalTrigger.current?.blur();
    }
    setModal({ type, ...props });
  };
  useEffect(() => {
    if (!modal) {
      modalTrigger.current?.focus({ preventScroll: true });
      modalTrigger.current = null;
    }
  }, [modal]);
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
    document.title = title + " · 有度";
  }, [title]);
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
  // Changing the diary date keeps the page mounted, so the date field keeps
  // focus while typing and an open form keeps its text.
  const screenPath = route.slice(0, page === "food" && route[1] === "diary" ? 2 : undefined);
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
      <aside className="sidebar" inert={!!modal} aria-hidden={!!modal}>
        <button className="brand" onClick={() => go("today")} aria-label="有度首页">
          <Plant size={37} weight="fill" />
          <span>有度</span>
        </button>
        <nav aria-label="主要功能">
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
              {id === "assistant" && <small className="mini-badge">演示</small>}
            </a>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <button className="profile-btn" onClick={() => go("settings")} aria-label="管理个人档案">
            <span className="avatar">
              <User size={22} weight="duotone" />
            </span>
            <span>
              {state.profile.name}
              <small>{state.demo ? "示例档案 · 切换" : "本机个人档案"}</small>
            </span>
            <CaretRight size={15} />
          </button>
        </div>
      </aside>
      <div className="main-shell" inert={!!modal} aria-hidden={!!modal}>
        <header className="topbar">
          <button className="mobile-brand" onClick={() => go("today")} aria-label="有度首页">
            <Plant weight="fill" size={27} />
            有度
          </button>
          <div className="header-right">
            {state.demo && (
              <button className="demo-switch" onClick={() => go("settings")}>
                示例档案 <CaretRight size={13} />
              </button>
            )}
            <button className="icon-btn" aria-label="打开 AI 助手" onClick={() => go("assistant")}>
              <Sparkle size={22} />
            </button>
            <button className="icon-btn" aria-label="查看所有模块" onClick={() => open("modules")}>
              <SquaresFour size={24} />
            </button>
          </div>
        </header>
        <main className="main" id="main-content" tabIndex={-1}>
          {state.demo && page !== "today" && (
            <button className="demo-switch inner-demo" onClick={() => go("settings")}>
              示例档案 · 换成我的资料 <CaretRight size={14} />
            </button>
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
              <Screen key={edition + ":" + state.profileId + screenPath.join("/")} {...common} />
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
      <nav className="bottom-nav" aria-label="常用功能" inert={!!modal} aria-hidden={!!modal}>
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
        <Suspense
          fallback={
            <div className="modal-backdrop">
              <div className="modal">{loading}</div>
            </div>
          }
        >
          <Modal modal={modal} {...common} close={() => setModal(null)} />
        </Suspense>
      )}
      {!!toast && (
        <div role="status" className="toast">
          <CheckCircle size={19} weight="fill" />
          {toast}
        </div>
      )}
    </div>
  );
}
