import { pendingInRange } from "./pending-food";
import { assistantFoodMatches } from "./catalog-core.js";
import { revisionOf, mealFingerprint } from "./nutrition-core.js";
import { loadFood, loadCatalog } from "./catalog";
import React, { useEffect, useRef, useState } from "react";
import {
  Sparkle,
  ArrowRight,
  ArrowUpRight,
  PaperPlaneTilt,
  ArrowCounterClockwise,
  ForkKnife,
} from "@phosphor-icons/react";
import { TODAY, recipeById, foodById, totals, uid, STORE_KEY } from "./model";
import { MealSentence } from "./MealSentence";
import { Btn, Section, Disclosure, Help, Note, fmt } from "./ui";
import {
  proposeAdjustment,
  applyAdjustment,
  restoreAdjustment,
  trainingSummary,
  isStructuredPlan,
  parseTrainingCommand,
  adjustmentStatus,
  adjustmentLabel,
  expiredAdjustmentMessage,
} from "./workflows";

export function AssistantPage({ state, go, update, getState, route, notify, accessNote }) {
  // "assistant/meal/日期" comes from the diary and only sets the day to record.
  const key = (route[1] !== "meal" && route.slice(1).join("/")) || "general";
  const context =
    route[1] === "recipe"
      ? { type: "recipe", id: route[2] }
      : route[1] === "food"
        ? { type: "food", id: route[2], recipeId: route[3] === "recipe" ? route[4] : null }
        : route[1] === "plan"
          ? { type: "plan", id: route[2] }
          : null;
  const chat = state.chats?.[key] || { messages: [], draft: "", context };
  // Typing stays in memory and is saved shortly after it pauses, when the page
  // is hidden, and when leaving; not a full write on every key.
  // Each keystroke also goes to sessionStorage (this tab only), so a refresh
  // right after typing does not lose text the debounced save has not written.
  // It remembers which saved draft it was typed over: if the profile's draft
  // changed since (another tab saved a newer one), the saved draft wins.
  const sessionKey = `youdu-assistant-draft:${STORE_KEY}:${state.profileId}:${key}`;
  const [draft, setDraft] = useState(() => {
    try {
      const kept = JSON.parse(sessionStorage.getItem(sessionKey));
      if (kept && kept.over === (chat.draft || "")) return kept.text;
    } catch {
      // Fall back to the saved draft.
    }
    return chat.draft || "";
  });
  const typed = useRef(draft);
  typed.current = draft;
  useEffect(() => {
    try {
      sessionStorage.setItem(
        sessionKey,
        JSON.stringify({ text: draft, over: getState().chats?.[key]?.draft || "" }),
      );
    } catch {
      // The profile save below still keeps it.
    }
  }, [draft, chat.draft]);
  const saveDraft = useRef();
  saveDraft.current = () => {
    const text = typed.current,
      owner = state.profileId;
    // A page without the editor role keeps the draft in memory only.
    if (!accessNote && text !== (getState().chats?.[key]?.draft || ""))
      update((s) => {
        if (s.profileId === owner) ensure(s).draft = text;
      });
  };
  useEffect(() => {
    const timer = setTimeout(() => saveDraft.current(), 800);
    return () => clearTimeout(timer);
  }, [draft]);
  useEffect(() => {
    const hide = () => {
      if (document.hidden) saveDraft.current();
    };
    const leave = () => saveDraft.current();
    document.addEventListener("visibilitychange", hide);
    window.addEventListener("pagehide", leave);
    return () => {
      document.removeEventListener("visibilitychange", hide);
      window.removeEventListener("pagehide", leave);
      saveDraft.current();
    };
  }, []);
  const messages = chat.messages,
    scroll = useRef();
  const recipe =
    context?.type === "recipe" ? recipeById[context.id] : recipeById[context?.recipeId];
  const [loadedFood, setLoadedFood] = useState(null),
    [busy, setBusy] = useState(false),
    [lookupError, setLookupError] = useState("");
  const request = useRef(false),
    alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const food = context?.type === "food" ? foodById[context.id] || loadedFood : null;
  useEffect(() => {
    let active = true;
    setLoadedFood(null);
    setLookupError("");
    if (context?.type === "food")
      loadFood(context.id)
        .then((f) => {
          if (active) setLoadedFood(f);
        })
        .catch((e) => {
          if (active) setLookupError(e.message);
        });
    return () => {
      active = false;
    };
  }, [context?.id]);
  const ensure = (s) => {
    s.chats ||= {};
    s.chats[key] ||= { messages: [], draft: "", context };
    return s.chats[key];
  };
  useEffect(() => {
    if (scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight;
  }, [messages.length]);
  const target =
    context?.type === "plan"
      ? state.plans.find((p) => p.id === context.id)
      : state.plans.find(
          (p) => p.date === TODAY && p.type === "workout" && !p.done && isStructuredPlan(p),
        );
  async function ask(text) {
    if (!text.trim() || request.current) return;
    if (context?.type === "food" && !food) {
      notify("食品来源尚未读取，请先打开对应食品核对");
      return;
    }
    const messageId = uid(),
      changeId = uid(),
      owner = state.profileId;
    request.current = true;
    setBusy(true);
    setLookupError("");
    try {
      const command = parseTrainingCommand(text),
        trainingTopic = !!command || /训练|调整|忙|分钟|不舒服/.test(text);
      const known = trainingTopic || /今天|记录|复盘|体重|来源|这道|菜谱/.test(text);
      const matches = known ? [] : assistantFoodMatches((await loadCatalog()).entries, text);
      if (!alive.current) return false;
      return update((s) => {
        if (s.profileId !== owner) return;
        const c = ensure(s);
        let answer,
          kind = "links",
          foodRefs = [];
        if (!s.demo && trainingTopic) {
          answer =
            "个人档案目前可以查询资料和汇总记录，尚不能分析身体情况或自动调整训练。请到运动与训练中自行安排。";
        } else if (command) {
          proposeAdjustment(s, {
            id: changeId,
            planId: target?.id,
            reason: text,
            date: TODAY,
            ...command,
          });
          answer =
            "以下是本地演示规则的处理结果。训练内容会与计划、执行页面同步；不会改动已记录的活动。";
          kind = "adjust";
        } else if (trainingTopic) {
          answer =
            "计划未改动。若要调整，可输入“今天想练10分钟”“今天想练20分钟”或“今天想练30分钟”；也可以选择“今天不舒服，暂停调整”。";
        } else if (matches.length) {
          kind = "food-search";
          foodRefs = matches.map((f) => ({
            id: f.id,
            revision: f.revision,
            name: f.name,
            stateSummary: f.stateSummary,
            identityWarning: f.identityWarning,
            needsReview: f.needsReview,
          }));
          answer = "找到以下食品，请按实际生熟、品种和加工状态选择（最多显示 8 项）。";
        } else if (/来源|食材|营养|这道|菜谱/.test(text)) {
          answer = food
            ? `${food.name}采用 ${food.state} 条目，原始基准为${food.basis}，数据来自 ${food.source}。点击下方回到具体食品核对。`
            : `${recipe?.name || "番茄炒蛋"}按原料用量与 USDA 条目计算。你可以查看食材，并返回这段对话继续。`;
          kind = "recipe";
        } else if (/今天|记录|复盘|体重/.test(text)) {
          const ms = s.meals.filter((m) => m.date === TODAY);
          answer = `今天有 ${ms.length} 条饮食记录，已记录约 ${fmt(totals(ms.flatMap((m) => m.items)).kcal)} 千卡；有 ${s.workouts.filter((w) => w.date === TODAY).length} 次活动。另有 ${pendingInRange(s, TODAY).length} 条摄入待核对，未计入上述营养。记录完整度未确认，不判断吃多或吃少。`;
          kind = "review";
        } else
          answer =
            "未找到匹配结果。可以输入食品名称或“查询＋食品名称”；也可汇总今天的记录。这版尚不能回答开放问题。";
        c.messages.push(
          { id: uid(), role: "user", text },
          {
            id: messageId,
            role: "assistant",
            text: answer,
            kind,
            foodRefs,
            recordFingerprint:
              kind === "review"
                ? JSON.stringify([
                    TODAY,
                    mealFingerprint(s.meals),
                    s.pendingMeals || [],
                    s.workouts,
                  ])
                : null,
            changeId: kind === "adjust" ? changeId : null,
          },
        );
        // Keep anything typed while the lookup was running.
        c.draft = typed.current === text ? "" : typed.current;
      });
    } catch (e) {
      if (alive.current) setLookupError(e.message);
    } finally {
      request.current = false;
      if (alive.current) setBusy(false);
    }
  }
  const linkFood = (id) =>
    go(
      "food-detail/" +
        id +
        "/revision/" +
        revisionOf(foodById[id]) +
        (recipe ? "/recipe/" + recipe.id : "") +
        "/chat/" +
        encodeURIComponent(key),
    );
  return (
    <>
      <div className="page-heading">
        <div>
          <h1>AI 助手</h1>
        </div>
      </div>
      {key === "general" && (
        <MealSentence day={route[2]} state={state} update={update} notify={notify} go={go} />
      )}
      <div className="assistant-layout">
        <section className={`chat-panel${messages.length ? "" : " is-empty"}`}>
          <div className="chat-top">
            <span className="ai-avatar">
              <Sparkle size={24} />
            </span>
            <div>
              <strong>资料查询</strong>
              <p>本地规则演示，不使用 Claude</p>
            </div>
            <label className="ai-enable">
              <span>启用演示</span>
              <input
                role="switch"
                aria-label="开启 AI 流程演示"
                type="checkbox"
                checked={state.settings.ai}
                onChange={(e) =>
                  update((s) => {
                    s.settings.ai = e.target.checked;
                  })
                }
              />
            </label>
          </div>
          {(recipe || food) && (
            <button
              className="context-chip"
              onClick={() =>
                food
                  ? linkFood(food.id)
                  : go("recipe/" + recipe.id + "/chat/" + encodeURIComponent(key))
              }
            >
              <ForkKnife size={17} />
              正在讨论：{food?.name || recipe?.name}
              <ArrowUpRight size={16} />
            </button>
          )}
          {context?.type === "plan" && (
            <button className="context-chip" onClick={() => go("workout-plan/" + context.id)}>
              正在讨论：{target?.title || "原训练安排"}
              <ArrowUpRight size={16} />
            </button>
          )}
          <div ref={scroll} className="chat-messages">
            {!messages.length && (
              <div className="chat-welcome">
                <span className="ai-avatar large">
                  <Sparkle size={32} />
                </span>
                <h2>今天想了解什么？</h2>
                <p>
                  {state.settings.ai
                    ? "选择一个场景，查询来源或核对记录。"
                    : "开启本地助手后，可查询来源或核对记录。"}
                  <br />
                  离开页面会保留对话。
                </p>
              </div>
            )}
            {messages.map((m) => {
              const change = state.changes.find((c) => c.id === m.changeId),
                status = change && adjustmentStatus(change);
              return (
                <div key={m.id} className={`chat-message ${m.role}`}>
                  <span className="message-label">
                    {m.role === "user" ? "你" : "有度 · 演示回答"}
                  </span>
                  <p>{m.text}</p>
                  {change && (
                    <div className="adjustment-card">
                      <span className={"workflow-status " + status}>
                        {adjustmentLabel(change, status)}
                      </span>
                      <p>{status === "expired" ? expiredAdjustmentMessage : change.explanation}</p>
                      {change.before && (
                        <div className="adjustment-diff">
                          <span>原安排：{trainingSummary(change.before)}</span>
                          <strong>
                            {status === "applied"
                              ? "调整后"
                              : status === "restored"
                                ? "已撤销的修改"
                                : "拟调整"}
                            ：{trainingSummary(change.after)}
                          </strong>
                        </div>
                      )}
                      {status === "pending" && (
                        <Btn
                          disabled={!state.settings.ai}
                          onClick={() =>
                            update((s) => {
                              applyAdjustment(s, change.id);
                            })
                          }
                        >
                          确认这次调整
                        </Btn>
                      )}
                      {change.status === "applied" && (
                        <Btn
                          kind="secondary"
                          onClick={() => {
                            const copy = structuredClone(state),
                              msg = restoreAdjustment(copy, change.id);
                            if (copy.changes.find((c) => c.id === change.id).status === "restored")
                              update((s) => {
                                restoreAdjustment(s, change.id);
                              });
                            notify(msg);
                          }}
                        >
                          <ArrowCounterClockwise size={17} />
                          恢复这次调整
                        </Btn>
                      )}
                      {change.planId && (
                        <button
                          className="text-link block-link"
                          onClick={() => go("workout-plan/" + change.planId)}
                        >
                          查看对应训练安排
                          <ArrowRight size={16} />
                        </button>
                      )}
                    </div>
                  )}
                  {m.recordFingerprint &&
                    m.recordFingerprint !==
                      JSON.stringify([
                        TODAY,
                        mealFingerprint(state.meals),
                        state.pendingMeals || [],
                        state.workouts,
                      ]) && (
                      <Note>
                        记录已更正，这段旧汇总已过时。请重新询问；今日与复盘已按新记录重算。
                      </Note>
                    )}
                  {m.kind === "food-search" && (
                    <div className="chat-links">
                      {m.foodRefs.map((ref) => (
                        <button
                          key={ref.id}
                          onClick={() =>
                            go(
                              "food-detail/" +
                                ref.id +
                                "/revision/" +
                                ref.revision +
                                "/chat/" +
                                encodeURIComponent(key),
                            )
                          }
                        >
                          <span className="food-identity">
                            {ref.name || foodById[ref.id]?.name || "食品详情"}
                            {ref.stateSummary && <small>{ref.stateSummary}</small>}
                            {ref.needsReview && (
                              <small>{ref.identityWarning ? "品种待核对" : "名称待核对"}</small>
                            )}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                  {m.kind === "recipe" && (
                    <div className="chat-links">
                      {!food && (
                        <button
                          onClick={() =>
                            go(
                              "recipe/" +
                                (recipe?.id || "tomato-eggs") +
                                "/chat/" +
                                encodeURIComponent(key),
                            )
                          }
                        >
                          打开菜谱
                          <ArrowRight size={16} />
                        </button>
                      )}
                      {(food
                        ? [food.id]
                        : (recipe || recipeById["tomato-eggs"]).ingredients
                            .slice(0, 2)
                            .map((i) => i.foodId)
                      ).map((id) => (
                        <button key={id} onClick={() => linkFood(id)}>
                          {foodById[id].name} · 食品详情
                          <ArrowUpRight size={16} />
                        </button>
                      ))}
                    </div>
                  )}
                  {m.kind === "review" && (
                    <div className="chat-links">
                      <button onClick={() => go("food/diary")}>核对饮食记录</button>
                      <button onClick={() => go("progress")}>打开进度复盘</button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          {lookupError && <p role="alert">{lookupError}，可重试查询或重新打开对应食品。</p>}
          {busy && <p role="status">正在查询食品资料…</p>}
          <div className="scenario-strip">
            {[
              "看看今天的记录",
              "这道菜的营养从哪来",
              ...(state.demo
                ? ["今天只有10分钟训练", "今天想练30分钟", "今天不舒服，暂停调整"]
                : []),
            ].map((t) => (
              <button disabled={!state.settings.ai || busy} key={t} onClick={() => ask(t)}>
                {t}
              </button>
            ))}
          </div>
          <form
            className="chat-compose"
            onSubmit={(e) => {
              e.preventDefault();
              if (state.settings.ai)
                ask(draft).then((sent) => {
                  if (sent) setDraft((current) => (current === draft ? "" : current));
                });
            }}
          >
            <input
              aria-label="给 AI 助手的消息"
              disabled={!state.settings.ai}
              placeholder={state.settings.ai ? "输入问题，或选择演示场景…" : "开启演示后可以提问"}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onBlur={() => saveDraft.current()}
              maxLength="1000"
            />
            <button
              className="send-btn"
              aria-label="发送消息"
              disabled={!state.settings.ai || busy || !draft.trim()}
            >
              <PaperPlaneTilt size={21} />
            </button>
          </form>
        </section>
        <div>
          <Section title="助手能力">
            {!state.demo && (
              <>
                <p>可查询资料、汇总记录；暂不能自动安排训练。</p>
                <Help title="关于助手演示">
                  这里的对话按固定规则回答，不使用
                  Claude。个人档案不启用固定时长的示例调整规则，也不会在后台修改计划。
                </Help>
              </>
            )}
            {state.demo && (
              <>
                {state.settings.adjustmentHold && (
                  <div className="adjustment-card">
                    <span className="workflow-status paused">调整已暂停</span>
                    <p>{state.settings.adjustmentHold}</p>
                    <Btn
                      kind="secondary"
                      onClick={() =>
                        update((s) => {
                          delete s.settings.adjustmentHold;
                        })
                      }
                    >
                      结束暂停演示
                    </Btn>
                  </div>
                )}
                <label className="toggle-row">
                  <span>
                    <strong>允许自动微调本次训练</strong>
                    <small>仅今天、尚未开始的居家示例训练</small>
                  </span>
                  <input
                    type="checkbox"
                    role="switch"
                    aria-label="允许自动微调本次训练"
                    disabled={!state.settings.ai || !state.demo}
                    checked={state.settings.autoAdjust}
                    onChange={(e) =>
                      update((s) => {
                        s.settings.autoAdjust = e.target.checked;
                      })
                    }
                  />
                </label>
                <p className="readable">
                  允许范围：10–20 分钟。范围内自动更新动作与组数；30
                  分钟示例须确认。有身体限制、已开始或已有执行记录时暂停。
                </p>
                <Note>
                  这些是原型场景规则，不是根据身体情况生成的训练处方。长期目标和实际记录不随之修改。
                </Note>
              </>
            )}
          </Section>
          <Disclosure title="本次对话使用的资料">
            <p>
              {context?.type === "plan"
                ? "训练安排：" + (target?.title || "已不存在")
                : food
                  ? "食品：" + food.name
                  : recipe
                    ? "菜谱：" + recipe.name
                    : "今天的饮食、活动与安排"}
            </p>
            {food && recipe && <p>来自菜谱：{recipe.name}</p>}
            <p>
              身高：{state.profile.height ? `${state.profile.height} 厘米` : "未填写"} · 目标：
              {state.profile.goal}
            </p>
            <p>报告原件不用于回答。</p>
            <button className="text-link block-link" onClick={() => go("settings")}>
              隐私与本机数据
              <ArrowRight size={16} />
            </button>
          </Disclosure>
          <Section title="继续上次对话">
            {Object.entries(state.chats || {})
              .filter(([k, c]) => c.messages.length && k !== key)
              .slice(-4)
              .map(([k, c]) => (
                <button
                  className="source-row"
                  key={k}
                  onClick={() => go("assistant" + (k === "general" ? "" : "/" + k))}
                >
                  <strong>
                    {c.context?.type === "recipe"
                      ? recipeById[c.context.id]?.name
                      : c.context?.type === "food"
                        ? foodById[c.context.id]?.name
                        : c.context?.type === "plan"
                          ? state.plans.find((p) => p.id === c.context.id)?.title || "训练对话"
                          : "日常对话"}
                  </strong>
                  <ArrowRight size={17} />
                </button>
              ))}
            <button className="text-link block-link" onClick={() => go("plan")}>
              查看计划与调整历史
              <ArrowRight size={16} />
            </button>
          </Section>
        </div>
      </div>
    </>
  );
}
