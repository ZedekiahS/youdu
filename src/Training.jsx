import { planStatus } from "./plan-state.js";
import {
  sessionElapsed,
  pauseSession,
  resumeSession,
  restSeconds,
  followPhase,
} from "./follow-clock.js";
import {
  RemoveRecord,
  DeletedRecords,
  RecordReview,
  RecoveredReview,
  UndoCorrection,
} from "./RecordRecovery";
import { SetReps } from "./WorkoutSets";
import { workoutDuplicates, resolveWorkoutDuplicates } from "./record-history.js";
import { WorkoutBuilder } from "./WorkoutBuilder";
import { FollowAlong } from "./FollowAlong";
import React, { useState, useEffect } from "react";
import { MotionPlayer } from "./MotionPlayer";
import media from "./motion.json";
import {
  Plus,
  ArrowRight,
  ArrowLeft,
  Clock,
  Play,
  Pause,
  CalendarPlus,
  BookOpenText,
  CaretRight,
  Check,
  ArrowsClockwise,
  MagnifyingGlass,
} from "@phosphor-icons/react";
import { TODAY, exercises, exerciseById, uid } from "./model";
import { Btn, Section, Disclosure, Help, Empty, Note } from "./ui";
import {
  planTraining,
  trainingFor,
  trainingSummary,
  isStructuredPlan,
  beginTraining,
  freeActivityPlans,
  repeatWorkout,
  exerciseProgress,
  sessionPrescription,
  trainingMinutes,
  finishTraining,
  toggleTrainingSet,
  adjustmentLabel,
} from "./workflows";

function ResumeActions({ session, update, go }) {
  function open(timed) {
    if (
      update((s) => {
        if (timed) resumeSession(s.activeWorkout);
        else {
          pauseSession(s.activeWorkout);
          delete s.activeWorkout.follow;
        }
      })
    )
      go("session");
  }
  return (
    <>
      <Btn onClick={() => open(true)}>
        <Play size={17} weight="fill" />
        继续计时训练
      </Btn>
      <Btn kind="secondary" onClick={() => open(false)}>
        {session.follow ? "结束跟练，只核对组次" : "只核对组次"}
      </Btn>
    </>
  );
}

function RepeatButton({ record, update, go, notify }) {
  return (
    <button
      className="text-link"
      onClick={() => {
        const id = uid();
        if (update((s) => repeatWorkout(s, record.id, id))) {
          notify("已加入今天的安排，开始后再记录实际完成情况");
          go("workout-plan/" + id);
        }
      }}
    >
      再练一次
    </button>
  );
}

function TrainingMoves({ moves, planId, go }) {
  return moves.map((move, index) => {
    const exercise = exerciseById[move.exerciseId];
    return (
      <button
        className="exercise-row"
        key={exercise.id}
        onClick={() => go("exercise/" + exercise.id + "/plan/" + planId)}
      >
        <span className="exercise-number">{index + 1}</span>
        <span className="exercise-name">
          <strong>{exercise.name}</strong>
          <small>{exercise.equipment}</small>
        </span>
        <span className="exercise-dose">
          {move.sets} 组 × {move.reps} 次
        </span>
        <CaretRight size={17} />
      </button>
    );
  });
}

export function WorkoutPage({ state, go, open, update, notify }) {
  const [tab, setTab] = useState("今日训练"),
    [q, setQ] = useState("");
  const found = exercises.filter((e) => (e.name + e.group + e.equipment).includes(q.trim()));
  const plans = state.plans
    .filter((p) => p.date === TODAY && p.type === "workout")
    .sort((a, b) => a.time.localeCompare(b.time));
  const current = state.activeWorkout;
  const progress = React.useMemo(() => exerciseProgress(state.workouts), [state.workouts]);
  const linkDays = tab === "训练历史" && new Set(freeActivityPlans(state).map((p) => p.date));
  return (
    <div className="training-view">
      <div className="page-heading">
        <div>
          <h1>运动与训练</h1>
        </div>
        <Btn kind="secondary" onClick={() => open("activity")}>
          <Plus size={18} />
          记录活动
        </Btn>
      </div>
      <div className="tabs">
        {["今日训练", "动作库", "训练历史"].map((t) => (
          <button
            key={t}
            className={tab === t ? "active" : ""}
            aria-pressed={tab === t}
            onClick={() => setTab(t)}
          >
            {t}
          </button>
        ))}
      </div>
      {tab === "今日训练" ? (
        <>
          {current && (
            <section className="panel training-resume">
              <div>
                <h2>{current.title || "进行中的训练"}</h2>
                <p>
                  {current.pausedAt ? "已暂停" : "进行中"} · 已完成 {current.checked.length} /{" "}
                  {sessionPrescription(current).reduce((n, move) => n + move.sets, 0)} 组
                </p>
                {current.formerPlanId && <p>原安排已变更，本次训练将单独保存。</p>}
              </div>
              <ResumeActions session={current} update={update} go={go} />
            </section>
          )}
          {plans.map((plan) => {
            const training = isStructuredPlan(plan) ? planTraining(plan) : null;
            return (
              <section className="panel training-schedule" key={plan.id}>
                <div className="training-overview">
                  <p className="training-time">
                    <Clock size={18} />
                    {plan.time}
                    <span>{current?.planId === plan.id ? "已开始" : planStatus(plan)}</span>
                  </p>
                  <h2>{plan.title}</h2>
                  <p>{training ? trainingSummary(training) : "自由活动 · 手动记录实际时长"}</p>
                  <Btn onClick={() => go("workout-plan/" + plan.id)}>
                    查看这次安排
                    <ArrowRight size={17} />
                  </Btn>
                </div>
                {training && (
                  <div className="training-moves">
                    <TrainingMoves moves={training.moves} planId={plan.id} go={go} />
                  </div>
                )}
              </section>
            );
          })}
          {!plans.length && (
            <section className="panel training-blank">
              <CalendarPlus size={44} weight="duotone" />
              <h2>今天还没有运动安排</h2>
              <Btn onClick={() => open("plan")}>
                <Plus size={17} />
                添加安排
              </Btn>
            </section>
          )}
          <div className="training-options">
            <WorkoutBuilder update={update} go={go} notify={notify} />
            <Disclosure title="基础训练模板" sub="居家基础练习 · 3 个动作">
              <p>每个动作 2 组，每组 5 次。</p>
              <Btn kind="secondary" onClick={() => go("workout-plan/template")}>
                查看模板
              </Btn>
            </Disclosure>
          </div>
        </>
      ) : tab === "动作库" ? (
        <>
          <div className="search-field">
            <MagnifyingGlass />
            <input
              aria-label="搜索动作"
              placeholder="搜索动作、部位或器械"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </div>
          <div className="exercise-grid">
            {found.map((e) => (
              <button className="exercise-card" key={e.id} onClick={() => go("exercise/" + e.id)}>
                <span className="exercise-cover">
                  {media[e.id] ? (
                    <img
                      className="exercise-poster"
                      src={
                        "/motion/" +
                        media[e.id].mediaVersion +
                        "/" +
                        media[e.id].clipId +
                        "-poster.png"
                      }
                      alt=""
                      loading="lazy"
                    />
                  ) : (
                    <BookOpenText size={42} weight="duotone" />
                  )}
                </span>
                <div className="exercise-card-copy">
                  <h2>{e.name}</h2>
                  <p>
                    {e.group} · {e.equipment}
                  </p>
                  <small>
                    {media[e.id] ? <Play size={13} weight="fill" /> : <BookOpenText size={15} />}
                    {media[e.id] ? "动作示范" : "文字步骤"}
                  </small>
                </div>
                <CaretRight size={17} />
              </button>
            ))}
          </div>
          {!found.length && (
            <Empty
              title="没有找到匹配的动作"
              text="换一个名称、身体部位或器械试试。"
              action={
                <Btn kind="secondary" onClick={() => setQ("")}>
                  清除搜索
                </Btn>
              }
            />
          )}
        </>
      ) : (
        <>
          <Section title="实际完成的活动">
            <RecoveredReview kind="workouts" state={state} update={update} notify={notify} />
            <RecordReview
              groups={workoutDuplicates(state)}
              state={state}
              onConfirm={(choices) => {
                if (
                  update((s) => {
                    for (const group of workoutDuplicates(s))
                      resolveWorkoutDuplicates(s, group, choices.get(group.key));
                  })
                )
                  notify("训练记录已核对，周报已更新");
              }}
            />
            {state.workouts.length ? (
              state.workouts
                .slice()
                .reverse()
                .map((w) => (
                  <div className="training-history" key={w.id}>
                    <strong>{w.title}</strong>
                    <p>
                      {w.date} · 实际 {w.duration} 分钟
                      {(w.sets > 0 || w.prescription) && " · " + w.sets + " 组"}
                    </p>
                    {w.completedSets?.length ? (
                      <p>
                        {w.completedSets
                          .map((m) => `${exerciseById[m.exerciseId].name} 第${m.set}组 ${m.reps}次`)
                          .join("；")}
                      </p>
                    ) : (
                      w.moves && <p>{w.moves.map((id) => exerciseById[id].name).join("、")}</p>
                    )}
                    {!!w.targetMinutes && <small>开始时安排：{w.targetMinutes} 分钟</small>}
                    {w.formerPlanId && <p>原安排已变更，本次训练已单独保存。</p>}
                    {progress.history.get(w.id).map(({ exerciseId, prev, diff }) => (
                      <p className="muted" key={exerciseId}>
                        {exerciseById[exerciseId]?.name} · 上次 {prev.sets} 组共 {prev.reps}{" "}
                        次，本次
                        {diff ? (diff > 0 ? "多 " : "少 ") + Math.abs(diff) + " 次" : "总次数持平"}
                      </p>
                    ))}
                    <div className="workflow-actions record-actions">
                      <RepeatButton record={w} update={update} go={go} notify={notify} />
                      {w.prescription && (
                        <button
                          className="text-link"
                          onClick={() => open("editWorkout", { entry: w })}
                        >
                          更正组次
                        </button>
                      )}
                      <button
                        className="text-link"
                        onClick={() => open("workoutDuration", { entry: w })}
                      >
                        更正时长
                      </button>
                      {!w.planId && !w.prescription && linkDays.has(w.date) && (
                        <button
                          className="text-link"
                          onClick={() => open("linkActivity", { entry: w })}
                        >
                          关联安排
                        </button>
                      )}
                      <UndoCorrection kind="workouts" record={w} update={update} notify={notify} />
                      {state.plans.some((p) => p.id === w.planId) && (
                        <button
                          className="text-link"
                          onClick={() => go("workout-plan/" + w.planId)}
                        >
                          查看关联安排
                        </button>
                      )}
                      <RemoveRecord kind="workouts" record={w} update={update} notify={notify} />
                    </div>
                  </div>
                ))
            ) : (
              <Empty title="从第一次记录开始" text="完成训练或手动记录活动后，会在这里留下记录。" />
            )}
          </Section>
          <DeletedRecords kind="workouts" state={state} update={update} notify={notify} />
        </>
      )}
    </div>
  );
}

export function WorkoutPlanPage({ state, go, route, update, open, notify }) {
  const template = route[1] === "template",
    plan = state.plans.find((p) => p.id === route[1]);
  if (!template && !plan)
    return (
      <Empty title="没有找到这项安排" action={<Btn onClick={() => go("plan")}>返回计划</Btn>} />
    );
  const structured = template || isStructuredPlan(plan),
    training = template ? trainingFor(20) : structured ? planTraining(plan) : null;
  const records = plan ? state.workouts.filter((w) => w.planId === plan.id) : [];
  const start = () => {
    if (state.activeWorkout) {
      notify("先继续或结束当前训练，未覆盖它的进度");
      go("session");
      return;
    }
    if (
      update((s) => {
        beginTraining(s, plan, uid());
      })
    )
      go("session");
  };
  return (
    <>
      <button className="back-link" onClick={() => go("plan")}>
        <ArrowLeft />
        目标与计划
      </button>
      <div className="page-heading">
        <div>
          <div className="eyebrow">{template ? "基础训练模板" : "本次训练"}</div>
          <h1>{plan?.title || "居家基础练习"}</h1>
          <p>
            {template
              ? "直接跟练，不影响已有计划"
              : `${plan.date} ${plan.time} · ${planStatus(plan)}`}
          </p>
        </div>
      </div>
      <Section
        className="training-moves"
        title={structured ? trainingSummary(training) : "自由活动"}
        sub={structured ? "按自己的节奏完成，预留时长不是计时目标" : "完成后填写实际活动时长"}
      >
        {structured && (
          <TrainingMoves moves={training.moves} planId={plan?.id || "template"} go={go} />
        )}
        <div className="workflow-actions">
          {structured &&
          state.activeWorkout &&
          (template
            ? !state.activeWorkout.planId && !state.activeWorkout.formerPlanId
            : state.activeWorkout.planId === plan.id) ? (
            <ResumeActions session={state.activeWorkout} update={update} go={go} />
          ) : structured ? (
            <Btn
              disabled={
                !!plan && (plan.date !== TODAY || plan.done || plan.skipped || records.length > 0)
              }
              onClick={start}
            >
              <Play size={18} />
              开始这次训练
            </Btn>
          ) : (
            <Btn
              disabled={plan.date > TODAY || plan.done || plan.skipped || records.length > 0}
              onClick={() =>
                open("activity", { planId: plan.id, name: plan.title, date: plan.date })
              }
            >
              记录实际活动
            </Btn>
          )}
          {plan &&
            structured &&
            plan.date <= TODAY &&
            !plan.done &&
            !plan.skipped &&
            !records.length &&
            state.activeWorkout?.planId !== plan.id && (
              <Btn kind="secondary" onClick={() => open("logWorkout", { plan })}>
                补记训练
              </Btn>
            )}
          {records.length === 1 && records[0].prescription && (
            <Btn kind="secondary" onClick={() => open("editWorkout", { entry: records[0] })}>
              更正组次
            </Btn>
          )}
          {plan && state.demo && (
            <Btn kind="secondary" onClick={() => go("assistant/plan/" + plan.id)}>
              讨论这次训练
            </Btn>
          )}
        </div>
        {records.length > 0 && (
          <p className="muted">
            这项安排已有 {records.length} 次执行记录。
            <RepeatButton record={records.at(-1)} update={update} go={go} notify={notify} />
          </p>
        )}
      </Section>
      {structured && !plan?.training && (
        <>
          <Note>通用训练模板，未按个人身体情况评估。请量力而行。</Note>
          {state.demo && (
            <Help title="示例训练如何安排">
              10 分钟版为 2 个动作各 1 组，20 分钟版为 3 个动作各 2 组，30 分钟版为 3 个动作各 3
              组。
            </Help>
          )}
        </>
      )}
      {plan && state.changes.some((change) => change.planId === plan.id) && (
        <Section title="这项安排的调整记录">
          {state.changes
            .filter((c) => c.planId === plan.id)
            .slice()
            .reverse()
            .map((c) => (
              <div className="change-row" key={c.id}>
                <strong>{c.reason}</strong>
                <p>{c.restored ? "已恢复" : adjustmentLabel(c)}</p>
                {c.before && c.after && (
                  <p>
                    {trainingSummary(c.before)} → {trainingSummary(c.after)}
                  </p>
                )}
              </div>
            ))}
        </Section>
      )}
    </>
  );
}

export function SessionPage({ state, go, update, notify }) {
  const session = state.activeWorkout;
  const previous = React.useMemo(() => exerciseProgress(state.workouts).latest, [state.workouts]);
  const [preview, setPreview] = useState(null);
  const [, setNow] = useState(Date.now),
    now = Date.now();
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  const seconds = session ? Math.floor(sessionElapsed(session, now) / 1000) : 0,
    rest = restSeconds(session, now);
  if (!session)
    return (
      <Empty
        title="没有进行中的训练"
        action={<Btn onClick={() => go("workout")}>运动与训练</Btn>}
      />
    );
  const prescription = sessionPrescription(session),
    total = prescription.reduce((n, m) => n + m.sets, 0);
  const finish = () => {
    if (!session.checked.length) {
      notify("请先记录至少一组");
      return;
    }
    if (
      !update((s) => {
        finishTraining(s);
      })
    )
      return;
    notify(session.planId ? "已保存实际训练及对应安排的进度" : "已保存本次训练");
    go("workout");
  };
  return (
    <div className="training-session">
      <button
        className="back-link"
        onClick={() => {
          if (update((s) => pauseSession(s.activeWorkout))) go("workout");
        }}
      >
        <ArrowLeft />
        暂时离开，暂停并保留进度
      </button>
      {session.formerPlanId && (
        <Note>原安排已变更，本次训练按开始日期单独保存，不计入新安排。</Note>
      )}
      <div className="page-heading">
        <div>
          <div className="eyebrow">{session.title || "居家基础练习"} · 开始时的安排</div>
          <h1>专注这一组</h1>
          <p>
            {session.targetMinutes ? `预留 ${session.targetMinutes} 分钟` : "未设定预留时长"} ·{" "}
            {prescription.length} 个动作 · 已完成 {session.checked.length} / {total} 组
          </p>
        </div>
        <div className="session-clock" role="timer" aria-label="训练计时">
          {session.pausedAt ? <Pause size={20} weight="fill" /> : <Clock size={23} />}
          {String(Math.floor(seconds / 60)).padStart(2, "0")}:
          {String(seconds % 60).padStart(2, "0")}
        </div>
      </div>
      <div
        className="progress-track"
        role="progressbar"
        aria-label="已完成组数"
        aria-valuemin={0}
        aria-valuenow={session.checked.length}
        aria-valuemax={total}
      >
        <div style={{ width: (session.checked.length / total) * 100 + "%" }} />
      </div>
      <div className="workflow-actions">
        <Btn
          kind="secondary"
          onClick={() =>
            update((s) => {
              if (s.activeWorkout.pausedAt) resumeSession(s.activeWorkout);
              else pauseSession(s.activeWorkout);
            })
          }
        >
          {session.pausedAt
            ? session.follow && followPhase(session.follow, now).kind === "done"
              ? "继续手动训练计时"
              : "继续训练计时"
            : "暂停训练计时"}
        </Btn>
        {!session.checked.length && (
          <Btn
            kind="secondary"
            onClick={() => {
              if (
                !update((s) => {
                  s.activeWorkout = null;
                })
              )
                return;
              notify("已结束未完成任何组的训练，未生成活动记录，原安排保留");
              go("workout");
            }}
          >
            结束本次，不记录活动
          </Btn>
        )}
      </div>
      <Help title="计时与进度说明">
        暂停、离开训练页或切到后台会停止计时；回来后点继续。动作示范的暂停和重播不改变训练计时。
      </Help>
      <FollowAlong state={state} update={update} notify={notify} prescription={prescription} />
      {!session.follow && preview && (
        <Section
          title={exerciseById[preview].name + " · 动作示范"}
          action={
            <button className="text-link" onClick={() => setPreview(null)}>
              收起示范
            </button>
          }
        >
          <MotionPlayer key={preview} exercise={exerciseById[preview]} showSteps />
        </Section>
      )}
      {!session.follow &&
        prescription.map((m, idx) => (
          <Section
            key={m.exerciseId}
            title={exerciseById[m.exerciseId].name}
            sub={exerciseById[m.exerciseId].equipment + " · 计划每组 " + m.reps + " 次"}
            action={
              <div className="workflow-actions">
                <button className="text-link" onClick={() => setPreview(m.exerciseId)}>
                  查看示范
                </button>
                <button className="text-link" onClick={() => go("exercise/" + m.exerciseId)}>
                  完整说明
                </button>
              </div>
            }
          >
            {previous.has(m.exerciseId) && (
              <p className="muted">
                上次 {previous.get(m.exerciseId).date} · {previous.get(m.exerciseId).sets} 组共{" "}
                {previous.get(m.exerciseId).reps} 次
              </p>
            )}
            {Array.from({ length: m.sets }, (_, i) => {
              const key = m.exerciseId + "-" + i,
                checked = session.checked.includes(key);
              return (
                <div className="set-row" key={key}>
                  <span>第 {i + 1} 组</span>
                  {checked ? (
                    <SetReps
                      move={m}
                      index={i}
                      value={session.actualReps?.[key]}
                      form="session-sets"
                      onChange={(e) => {
                        if (!e.target.validity.valid) return;
                        const reps = e.target.valueAsNumber;
                        update((s) => {
                          s.activeWorkout.actualReps ||= {};
                          s.activeWorkout.actualReps[key] = reps;
                        });
                      }}
                    />
                  ) : (
                    <strong>{m.reps} 次</strong>
                  )}
                  <button
                    className={`set-check ${checked ? "done" : ""}`}
                    aria-pressed={checked}
                    onClick={() => {
                      const time = Date.now();
                      if (update((s) => toggleTrainingSet(s.activeWorkout, key, time)))
                        setNow(time);
                    }}
                  >
                    {checked ? "已完成" : "完成这一组"}
                    <Check size={18} />
                  </button>
                </div>
              );
            })}
            {!session.checked.some((k) => k.startsWith(m.exerciseId + "-")) && (
              <label className="swap-move">
                <ArrowsClockwise size={17} />
                换一个动作（仅本次）
                <select
                  aria-label={`把${exerciseById[m.exerciseId].name}换成`}
                  value=""
                  onChange={(e) => {
                    const id = e.target.value;
                    if (
                      id &&
                      update((s) => {
                        s.activeWorkout.prescription = structuredClone(prescription);
                        s.activeWorkout.prescription[idx].exerciseId = id;
                        s.activeWorkout.moves = s.activeWorkout.prescription.map(
                          (p) => p.exerciseId,
                        );
                      })
                    )
                      notify("仅替换本次动作，安排和模板保持不变");
                  }}
                >
                  <option value="">选择动作</option>
                  {exercises
                    .filter((e) => !prescription.some((p) => p.exerciseId === e.id))
                    .map((e) => (
                      <option key={e.id} value={e.id}>
                        {e.name} · {e.equipment}
                      </option>
                    ))}
                </select>
              </label>
            )}
          </Section>
        ))}
      {!session.follow && (
        <form id="session-sets" className="session-bottom" onSubmit={(e) => e.preventDefault()}>
          <span>
            <Clock size={18} />
            <span>
              {session.pausedAt ? "已暂停 · " : ""}
              {session.checked.length
                ? `保存计入 ${trainingMinutes(session, now)} 分钟 · ${session.checked.length} 组`
                : "还没有记录组次"}
              {rest > 0 && ` · 休息计时 ${rest} 秒`}
            </span>
          </span>
          <Btn
            type="button"
            onClick={(e) => {
              if (e.currentTarget.form.reportValidity()) finish();
            }}
          >
            结束并保存训练
            <Check size={19} />
          </Btn>
        </form>
      )}
    </div>
  );
}
