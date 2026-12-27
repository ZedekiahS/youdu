import { shoppingItems, checkShopping, changeShoppingRecipe } from "./preparation-state.js";
import { writeReportFiles } from "./report-write.js";
import { profileFor } from "./report-management.js";
import { DateInput } from "./DateInput";
import { resolvePending } from "./pending-food";
import { reviseRecord, addMeal } from "./record-history.js";
import { localDate, mealSlotNow } from "./day-clock.js";
import React, { useState, useEffect, useRef } from "react";
import {
  X,
  BookOpen,
  ForkKnife,
  Scales,
  Drop,
  PersonSimpleWalk,
  Sparkle,
} from "@phosphor-icons/react";
import { nav } from "./nav.js";
import {
  foodById,
  recipeById,
  TODAY,
  uid,
  totals,
  makeMeal,
  reportStore,
  profileWriter,
  STORE_KEY,
} from "./model";
import {
  cookedPortion,
  gramsForServings,
  remainingServings,
  portionItems,
  logPlannedTraining,
  activityLink,
  freeActivityPlans,
  updateWorkoutPlan,
  planTraining,
  trainingResult,
} from "./workflows";
import { PortionInput } from "./PortionInput";
import { estimateTargets, ACTIVITY } from "./targets.js";
import { LabelFoodForm } from "./LabelFood";
import { WorkoutSets } from "./WorkoutSets";
import { MealPicker } from "./MealPicker";
import { BackupCapacity, VolumeDownloads } from "./BackupControls";
import { amountUnit, nutrientReading } from "./nutrition-core.js";
import { Btn, Note, Nutri, Empty, fmt } from "./ui";
const titles = {
  weight: "记录体重",
  meal: "确认饮食记录",
  water: "记录饮水",
  activity: "记录活动",
  linkActivity: "关联活动安排",
  workoutDuration: "更正训练时长",
  editWorkout: "更正训练记录",
  logWorkout: "补记训练",
  plan: "添加计划",
  editPlan: "修改计划",
  report: "保存身体资料",
  modules: "全部功能",
  quick: "快捷记录",
  editMeal: "修改饮食记录",
  preview: "资料原件预览",
  member: "添加模拟成员",
  goal: "调整阶段目标",
  shopping: "备餐购物清单",
  labelFood: "照标签录入食品",
  reviewLabels: "核对食品标签",
  matchMeal: "选择对应食品或菜谱",
  backupVolumes: "分卷下载完整备份",
};
function GoalTargets({ state }) {
  const p = state.profile,
    [estimate, setEstimate] = useState(null);
  const field = (name, label, min, max, value) => (
    <label>
      {label}
      <input name={name} type="number" min={min} max={max} defaultValue={value || ""} />
    </label>
  );
  function suggest(e) {
    const form = e.currentTarget.form,
      f = Object.fromEntries(new FormData(form));
    const result = estimateTargets(
      {
        sex: f.sex,
        birthYear: Number(f.birthYear),
        height: p.height,
        weight: state.weights.at(-1)?.value,
        activity: f.activity,
        goal: f.goal,
      },
      Number(TODAY.slice(0, 4)),
    );
    setEstimate({ ...result, goal: f.goal });
    if (result.missing.length) return;
    form.elements.kcal.value = result.kcal;
    form.elements.proteinTarget.value = result.protein;
    if (!form.elements.fiberTarget.value) form.elements.fiberTarget.value = result.fiber;
    if (!form.elements.sodiumLimit.value) form.elements.sodiumLimit.value = result.sodium;
  }
  return (
    <>
      <div className="form-grid">
        {field("kcal", "每日热量参考值（千卡）", 500, 6000, p.kcal)}
        {field("proteinTarget", "蛋白质（克/日）", 10, 400, p.proteinTarget)}
        {field("fiberTarget", "膳食纤维（克/日）", 5, 100, p.fiberTarget)}
        {field("sodiumLimit", "钠上限（毫克/日）", 300, 6000, p.sodiumLimit)}
      </div>
      <details className="inline-disclosure">
        <summary>按身高、体重估算一组起始值</summary>
        <div className="form-grid">
          <label>
            性别
            <select name="sex" defaultValue={p.sex || ""}>
              <option value="">未填写</option>
              <option>女</option>
              <option>男</option>
            </select>
          </label>
          {field("birthYear", "出生年份", 1920, Number(TODAY.slice(0, 4)) - 18, p.birthYear)}
          <label>
            日常活动水平
            <select name="activity" defaultValue={p.activity || ""}>
              <option value="">未填写</option>
              {Object.keys(ACTIVITY).map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </label>
        </div>
        <Btn type="button" kind="secondary" onClick={suggest}>
          估算并填入上面
        </Btn>
        {estimate?.missing.length ? (
          <p role="alert">还需要：{estimate.missing.join("、")}</p>
        ) : estimate ? (
          <p role="status">
            静息消耗约 {estimate.bmr} 千卡，加上日常活动约 {estimate.tdee} 千卡；已按“
            {estimate.goal}”填入，可以再改。
          </p>
        ) : null}
        <p className="muted">
          用 Mifflin-St Jeor 公式和最近一次体重估算；减脂按日常消耗的
          85%，且不低于静息消耗；蛋白质按每千克体重 1.0 到 1.6 克，膳食纤维 25
          克，钠参考世界卫生组织每日 2000
          毫克以下。孕期、哺乳期、慢性病或在医生指导下控制饮食时，以医生或营养师的建议为准。
        </p>
      </details>
      <Note>这些值由你设定，仅作每日对照，不是专业评估建议。</Note>
    </>
  );
}
export function Modal({ modal, close, ...props }) {
  const ref = useRef();
  useEffect(() => {
    const old = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    ref.current?.querySelector("button,input")?.focus();
    const key = (e) => {
      if (e.key === "Escape") close();
      if (e.key === "Tab") {
        const els = [
          ...ref.current.querySelectorAll("button,input,select,textarea,a[href]"),
        ].filter((x) => !x.disabled && x.getClientRects().length);
        if (e.shiftKey && document.activeElement === els[0]) {
          e.preventDefault();
          els.at(-1)?.focus();
        } else if (!e.shiftKey && document.activeElement === els.at(-1)) {
          e.preventDefault();
          els[0]?.focus();
        }
      }
    };
    document.addEventListener("keydown", key);
    return () => {
      document.body.style.overflow = old;
      document.removeEventListener("keydown", key);
    };
  }, []);
  useEffect(() => {
    ref.current?.querySelector("button")?.focus();
  }, [modal.type]);
  return (
    <div
      className="modal-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div
        ref={ref}
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-label={titles[modal.type] || "详情"}
      >
        <div className="modal-title">
          <h2>{titles[modal.type] || "详情"}</h2>
          <button aria-label="关闭对话框" className="icon-btn" onClick={close}>
            <X size={23} />
          </button>
        </div>
        {props.accessNote}
        <Content
          key={modal.type + (modal.entry?.id || modal.batchId || "")}
          modal={modal}
          close={close}
          {...props}
        />
      </div>
    </div>
  );
}
function Content({ modal, state, update, getState, go, open, notify, close }) {
  const saving = useRef(false),
    entryId = useRef(uid());
  const pendingId = useRef(
    modal.type === "meal" ? state.recordContext?.pendingId : undefined,
  ).current;
  const pending = pendingId ? state.pendingMeals?.find((m) => m.id === pendingId) : null;
  const batchId = modal.batchId || modal.entry?.batchId;
  const batch = state.batches?.find((b) => b.id === batchId);
  const pendingWeight =
    batch?.cookedGrams && pending?.correctedAmount?.unit === "克"
      ? pending.correctedAmount.value
      : null;
  const servings = batch?.servings || modal.servings || 1;
  const left = batch ? remainingServings(state, batch.id, modal.entry?.id) : servings;
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [byWeight, setByWeight] = useState(
      Boolean(batch?.cookedGrams && (!modal.entry || modal.entry.batchUnit === "g")),
    ),
    [portion, setPortion] = useState(() =>
      byWeight
        ? modal.entry
          ? gramsForServings(batch, modal.entry.batchPortions)
          : (pendingWeight ?? "")
        : (modal.portion ?? modal.entry?.batchPortions ?? Math.min(1, left)),
    ),
    [chosenType, setChosenType] = useState("habit"),
    [chosenWaterDate, setWaterDate] = useState(null),
    [chosenActivityDate, setActivityDate] = useState(null),
    [selectedReport, setSelectedReport] = useState(null),
    [url, setUrl] = useState("");
  const [items, setItems] = useState(() =>
    structuredClone(modal.items || modal.entry?.items || []),
  );
  const [excluded, setExcluded] = useState([]);
  const chooseFoods = modal.combination && items.length > 1;
  const available = byWeight ? gramsForServings(batch, left) : left;
  useEffect(() => {
    if (modal.type === "preview") {
      let obj;
      let active = true;
      reportStore("get", modal.report.id)
        .then((blob) => {
          if (!active) return;
          if (blob) {
            obj = URL.createObjectURL(blob);
            setUrl(obj);
          } else setError("此浏览器没有找到对应原件。");
        })
        .catch(() => setError("无法读取本机原件。"));
      return () => {
        active = false;
        if (obj) URL.revokeObjectURL(obj);
      };
    }
  }, [modal.type]);
  const save = (fn, msg, then) => {
    if (saving.current) return;
    saving.current = true;
    if (!update(fn)) {
      saving.current = false;
      return;
    }
    notify(msg);
    close();
    then?.();
  };
  const planForm = modal.type === "plan" || modal.type === "editPlan",
    planType = modal.entry?.type || chosenType;
  const isMeal = modal.type === "meal" || modal.type === "editMeal";
  const defaultDate =
    modal.entry?.date || modal.date || (isMeal && state.recordContext?.date) || TODAY;
  const waterDate = chosenWaterDate ?? defaultDate;
  const activityDate = chosenActivityDate ?? defaultDate;
  const linking = modal.type === "linkActivity";
  const activityOptions =
    (linking || modal.type === "activity") && !modal.planId && activityDate
      ? freeActivityPlans(state, activityDate)
      : [];
  // Single foods use their original amount unit (g or ml).
  const usesPortion = Boolean(batch) || (modal.type === "meal" && modal.portion != null);
  const amount = Number(portion);
  const validPortion = Number.isFinite(amount) && amount > 0 && amount <= available;
  const weighed = byWeight && validPortion ? cookedPortion(batch, amount) : null;
  const allocation = batch
    ? { batchId, batchPortions: weighed?.batchPortions ?? amount, batchUnit: weighed?.batchUnit }
    : {};
  const mealItems = usesPortion
    ? validPortion
      ? (weighed?.items ?? portionItems(batch || { items, servings }, amount))
      : []
    : chooseFoods
      ? items.filter((_, i) => !excluded.includes(i))
      : items;
  const validMeal =
    mealItems.length > 0 && mealItems.every((i) => Number.isFinite(i.grams) && i.grams > 0);
  const mealPreview = validMeal ? (
    <Nutri value={totals(mealItems)} detailed />
  ) : (
    <p role="status" className="muted">
      {byWeight
        ? "请输入实际吃掉的克数，不能超过尚可记录的熟重。"
        : usesPortion
          ? "请核对份数与可记录的份量。"
          : chooseFoods && !mealItems.length
            ? "请至少选择一项食品。"
            : "请输入大于零的食材用量。"}
    </p>
  );
  const submit = async (e) => {
    e.preventDefault();
    setError("");
    const f = Object.fromEntries(new FormData(e.currentTarget));
    if (modal.type === "weight")
      save((s) => {
        const old = modal.entry
          ? s.weights.find((w) => w.id === modal.entry.id)
          : s.weights.find((w) => w.date === f.date);
        const patch = { date: f.date, value: Number(f.value), source: "手动记录" };
        if (old) reviseRecord(s, "weights", old.id, patch);
        else {
          s.weights.push({ id: entryId.current, ...patch });
          s.weights.sort((a, b) => a.date.localeCompare(b.date));
        }
      }, "体重已保存，趋势已更新");
    if (modal.type === "water")
      save((s) => {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(f.date) || f.date > TODAY) throw Error("请核对日期");
        const amount = Number(f.amount);
        if (!Number.isFinite(amount) || amount < 0) throw Error("请填写饮水量");
        if (f.mode === "total") {
          if (amount) s.water[f.date] = amount;
          else delete s.water[f.date];
          // A later addition must not look like a second correction to an in-flight upload.
          s.waterCorrected = { ...s.waterCorrected, [f.date]: entryId.current };
        } else s.water[f.date] = (s.water[f.date] || 0) + amount;
      }, "饮水已保存");
    if (isMeal) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(f.date) || f.date > TODAY || !validMeal) {
        setError("请核对日期与食品份量");
        return;
      }
      if (batch && f.date < batch.date) {
        setError("摄入日期不能早于这次制作日期。");
        return;
      }
      if (modal.type === "meal") {
        const again = modal.backToSearch && !pendingId;
        const recorded = (s) => {
          if (s.meals.some((m) => m.id === entryId.current)) return;
          const title = excluded.length
            ? mealItems.map((i) => (i.snapshot || foodById[i.foodId]).name).join("、")
            : modal.name;
          const meal = {
            ...makeMeal(title, mealItems, f.meal, f.date),
            id: entryId.current,
            quantityMethod: f.quantityMethod,
            recipeId: modal.recipeId,
            ...allocation,
          };
          if (pendingId) resolvePending(s, pendingId, meal);
          else addMeal(s, meal);
          if (s.recordContext) Object.assign(s.recordContext, { date: f.date, meal: f.meal });
        };
        save(recorded, `已记入${f.meal}${again ? "，可继续添加" : ""}`, () => {
          if (again) go("food/foods", { date: f.date, meal: f.meal });
          else if (pendingId) go("food/diary/" + f.date);
        });
      } else
        save((s) => {
          reviseRecord(s, "meals", modal.entry.id, {
            items: mealItems,
            ...allocation,
            date: f.date,
            meal: f.meal,
            quantityMethod: f.quantityMethod,
          });
        }, "记录已更正，相关汇总已重算");
    }
    if (modal.type === "workoutDuration")
      save((s) => {
        reviseRecord(s, "workouts", modal.entry.id, { duration: Number(f.duration) });
      }, "实际时长已更正，周报已更新");
    if (modal.type === "logWorkout" || modal.type === "editWorkout") {
      const actual = Object.fromEntries(
        Object.keys(f)
          .filter((k) => k.startsWith("reps-"))
          .map((k) => [k.slice(5), Number(f[k])]),
      );
      if (!Object.keys(actual).length) return setError("请先勾选至少一组");
      save(
        (s) => {
          const duration = Number(f.duration);
          if (modal.plan) logPlannedTraining(s, modal.plan.id, entryId.current, duration, actual);
          else
            reviseRecord(s, "workouts", modal.entry.id, {
              ...trainingResult(modal.entry.prescription, Object.keys(actual), actual),
              duration,
            });
        },
        modal.plan ? "训练已补记，计划进度已更新" : "训练已更正，相关汇总已重算",
      );
    }
    if (modal.type === "activity")
      save((s) => {
        const planId = modal.planId || f.activityPlan;
        const link = planId
          ? activityLink(s, planId, f.date, modal.planId ? modal.date : f.date)
          : { planId: null };
        s.workouts.push({
          id: uid(),
          ...link,
          date: f.date,
          title: f.title,
          duration: Number(f.duration),
          sets: 0,
          source: "手动记录",
        });
        if (planId)
          updateWorkoutPlan(
            s,
            s.plans.find((p) => p.id === planId),
          );
      }, "活动已记录");
    if (linking)
      save((s) => {
        const w = s.workouts.find((w) => w.id === modal.entry.id);
        if (!w || w.planId || w.prescription || w.date !== modal.entry.date)
          throw Error("活动记录已变更，请重新核对");
        reviseRecord(s, "workouts", w.id, activityLink(s, f.activityPlan, w.date));
      }, "已关联安排，活动只计入一次");
    if (modal.type === "plan")
      save((s) => {
        s.plans.push({
          id: uid(),
          date: f.date,
          time: f.time,
          type: f.type,
          title: f.title,
          minutes: f.type === "workout" ? Number(f.minutes) : undefined,
          templateId: f.type === "workout" ? f.templateId : undefined,
        });
      }, "已加入计划，尚未计入完成");
    if (modal.type === "editPlan")
      save((s) => {
        const p = s.plans.find((p) => p.id === modal.entry.id);
        if (!p || p.done || s.activeWorkout?.planId === p.id)
          throw Error("安排已变更，请返回核对后再修改");
        Object.assign(p, { date: f.date, time: f.time, title: f.title });
        if ("minutes" in f) p.minutes = Number(f.minutes);
        p.revision = (p.revision || 0) + 1;
      }, "计划已修改");
    if (modal.type === "member")
      save(
        (s) => s.family.push({ id: uid(), name: f.name, recipes: true, progress: false }),
        "模拟成员已添加，没有发送邀请",
      );
    if (modal.type === "goal")
      save((s) => {
        const now = new Date();
        s.changes.push({
          id: uid(),
          date: localDate(now),
          time: now.toISOString(),
          kind: "goal",
          before: { ...s.profile },
          reason: "用户手动调整阶段目标",
        });
        const num = (v) => (v ? Number(v) : null);
        s.profile.goal = f.goal;
        s.profile.targetWeight = num(f.targetWeight);
        s.profile.kcal = num(f.kcal);
        s.profile.proteinTarget = num(f.proteinTarget);
        s.profile.fiberTarget = num(f.fiberTarget);
        s.profile.sodiumLimit = num(f.sodiumLimit);
        s.profile.sex = f.sex || null;
        s.profile.birthYear = num(f.birthYear);
        s.profile.activity = f.activity || null;
      }, "目标已更新，保留了修改历史");
    if (modal.type === "report") {
      const file = f.file;
      if (!file?.size) {
        setError("请选择一份文件");
        return;
      }
      if (file.size > 15 * 1024 * 1024) {
        setError("每份文件最多 15 MiB");
        return;
      }
      if (!["image/png", "image/jpeg", "image/webp", "application/pdf"].includes(file.type)) {
        setError("请选择 PNG、JPEG、WebP 或 PDF");
        return;
      }
      if (saving.current) return;
      saving.current = true;
      setBusy(true);
      try {
        const id = uid(),
          owner = state.profileId;
        const warning = await profileWriter.withFiles(() =>
          writeReportFiles({
            files: [{ id, blob: file }],
            operationId: id,
            storage: localStorage,
            key: STORE_KEY,
            store: reportStore,
            getState,
            persist: () =>
              update((s) =>
                profileFor(s, owner).reports.push({
                  id,
                  name: file.name,
                  type: file.type,
                  size: file.size,
                  date: f.date,
                  note: f.note,
                  status: "未提取 · 待核对",
                }),
              ),
          }),
        );
        notify(warning || "资料已保存至本机，未发送给 AI");
        close();
      } catch (e) {
        setError("保存失败：" + e.message);
      } finally {
        saving.current = false;
        setBusy(false);
      }
    }
  };
  if (modal.type === "modules")
    return (
      <div className="module-grid">
        {nav.map(([id, name, Icon]) => (
          <button
            key={id}
            onClick={() => {
              close();
              go(id);
            }}
          >
            <Icon size={26} />
            <span>{name}</span>
          </button>
        ))}
        <button
          onClick={() => {
            close();
            go("sources");
          }}
        >
          <BookOpen size={26} />
          <span>来源与依据</span>
        </button>
      </div>
    );
  if (modal.type === "quick")
    return (
      <div className="module-grid quick-actions">
        <button
          className="quick-sentence"
          onClick={() => {
            close();
            go("assistant");
          }}
        >
          <Sparkle size={29} />
          <span>拍照或一句话记餐</span>
        </button>
        {[
          ["meal", "饮食", ForkKnife],
          ["weight", "体重", Scales],
          ["water", "饮水", Drop],
          ["activity", "活动", PersonSimpleWalk],
        ].map(([id, name, Icon]) => (
          <button
            key={id}
            onClick={() => {
              if (id === "meal") {
                close();
                go("food/foods");
              } else open(id);
            }}
          >
            <Icon size={29} />
            <span>记录{name}</span>
          </button>
        ))}
      </div>
    );
  if (modal.type === "backupVolumes") return <VolumeDownloads modal={modal} close={close} />;
  if (modal.type === "matchMeal")
    return (
      <MealPicker
        state={state}
        name={modal.name}
        onPick={(option) => {
          close();
          modal.onPick(option);
        }}
      />
    );
  if (modal.type === "reviewLabels") {
    const canUpdate = modal.changes.some((c) => c.replacement);
    const updateRecipe = modal.recipeAction === "更新配方";
    return (
      <>
        <p>
          {updateRecipe
            ? "按整道菜比较。更新后用于今后的制作和记餐，已有记录保持不变。"
            : modal.recipeAction
              ? `按整道菜比较。只影响${modal.recipeAction}，配方和已有记录不变。`
              : "只影响本次记录，以前的饮食保持不变。"}
        </p>
        {modal.changes.map((c, i) => (
          <p key={i}>
            {c.name} · {c.reason}
            {!c.replacement
              ? "，仅可沿用旧值"
              : c.replacement !== c.name
                ? " → " + c.replacement
                : ""}
          </p>
        ))}
        <div className="workflow-actions">
          {canUpdate && (
            <Btn
              onClick={() => {
                close();
                modal.onChoose(true);
              }}
            >
              {updateRecipe ? "用最新标签更新配方" : "用最新标签"} ·{" "}
              {nutrientReading(modal.after, "kcal").text} 千卡
            </Btn>
          )}
          <Btn
            kind="secondary"
            onClick={() => {
              close();
              modal.onChoose(false);
            }}
          >
            {modal.recipeAction ? "沿用原配方" : "沿用当时记录"} ·{" "}
            {nutrientReading(modal.before, "kcal").text} 千卡
          </Btn>
        </div>
      </>
    );
  }
  if (modal.type === "labelFood")
    return (
      <LabelFoodForm
        entry={modal.entry}
        name={modal.name}
        onSaved={modal.onSaved}
        update={update}
        notify={notify}
        close={close}
        go={go}
      />
    );
  if (modal.type === "preview")
    return (
      <>
        {url ? (
          modal.report.type.startsWith("image/") ? (
            <img className="report-preview" src={url} alt={modal.report.name} />
          ) : (
            <iframe title="本地报告原件" className="report-pdf" src={url} />
          )
        ) : (
          <p>{error || "正在读取本机文件…"}</p>
        )}
        {url && (
          <a className="text-link" href={url} download={modal.report.name}>
            下载原件 · {modal.report.name}
          </a>
        )}
        {modal.report.note && <p className="muted">{modal.report.note}</p>}
      </>
    );
  if (modal.type === "shopping") {
    const grouped = shoppingItems(state, recipeById);
    return (
      <>
        {grouped.length ? (
          <>
            <p className="muted">调整本次采购份数或移出清单，不会修改配方和计划。</p>
            {state.shopping.map((id) => {
              const recipe = state.customRecipes?.[id] || recipeById[id];
              const n = state.recipeDrafts?.[id]?.servings ?? recipe.servings;
              return (
                <div key={id} className="shopping-recipe">
                  <strong>{recipe.name}</strong>
                  <select
                    aria-label={recipe.name + "采购份数"}
                    value={state.shoppingServings?.[id] ?? "default"}
                    onChange={(e) =>
                      update((s) =>
                        changeShoppingRecipe(
                          s,
                          recipeById,
                          id,
                          Number(e.target.value) || "default",
                        ),
                      )
                    }
                  >
                    <option value="default">随配方 · {n} 份</option>
                    {Array.from({ length: 12 }, (_, i) => (
                      <option key={i} value={i + 1}>
                        {i + 1} 份
                      </option>
                    ))}
                  </select>
                  <button
                    className="text-link"
                    aria-label={"移出清单 " + recipe.name}
                    onClick={() => update((s) => changeShoppingRecipe(s, recipeById, id, "remove"))}
                  >
                    移出
                  </button>
                </div>
              );
            })}
            {grouped.map((i) => (
              <label className="check-row" key={i.foodId}>
                <input
                  type="checkbox"
                  checked={state.shoppingChecked?.[i.foodId] === i.grams}
                  onChange={(e) =>
                    update((s) => checkShopping(s, i.foodId, e.target.checked, recipeById))
                  }
                />
                <span>{(i.snapshot || foodById[i.foodId]).name}</span>
                <strong>
                  {fmt(i.grams, 2)} {amountUnit(i.snapshot || foodById[i.foodId])}
                </strong>
              </label>
            ))}
            <Btn
              kind="secondary"
              onClick={() => {
                if (
                  !update((s) => {
                    s.shopping = [];
                    s.shoppingServings = {};
                    s.shoppingChecked = {};
                  })
                )
                  return;
                close();
                notify("已清空备餐清单");
              }}
            >
              清空清单
            </Btn>
          </>
        ) : (
          <Empty text="先在菜谱详情中加入备餐清单。" />
        )}
      </>
    );
  }

  return (
    <form className="form" onSubmit={submit}>
      {["weight", "water", "meal", "activity", "plan", "editPlan", "report", "editMeal"].includes(
        modal.type,
      ) && (
        <label>
          日期
          <DateInput
            name="date"
            defaultValue={defaultDate}
            onChange={
              modal.type === "water"
                ? (e) => setWaterDate(e.target.value)
                : modal.type === "activity"
                  ? (e) => setActivityDate(e.target.value)
                  : undefined
            }
            min={modal.type === "activity" && modal.planId ? modal.date : batch?.date}
            max={planForm ? undefined : TODAY}
            required
          />
        </label>
      )}
      {modal.type === "weight" && (
        <>
          <label>
            体重（千克）
            <input
              name="value"
              type="number"
              min="20"
              max="350"
              step="0.1"
              defaultValue={modal.entry?.value ?? ""}
              required
            />
          </label>
          <Note>
            {!modal.entry &&
              state.weights.length > 0 &&
              `上次测量 ${state.weights.at(-1).date} · ${state.weights.at(-1).value} 千克。`}
            同一天再次记录会更正当天数值，其他日期保留。
          </Note>
        </>
      )}
      {modal.type === "water" && (
        <>
          <label>
            饮水量（毫升）
            <input
              name="amount"
              type="number"
              min="0"
              max="6000"
              step="1"
              defaultValue="250"
              required
            />
          </label>
          <label>
            记录方式
            <select name="mode" defaultValue="add">
              <option value="add">在当天已记录量上增加</option>
              <option value="total">更正为当天总量（填 0 清除）</option>
            </select>
          </label>
          {waterDate && waterDate <= TODAY && (
            <Note>
              {waterDate === TODAY ? "今天" : `${waterDate} `}已记录 {state.water[waterDate] || 0}{" "}
              毫升。
            </Note>
          )}
        </>
      )}
      {["meal", "editMeal"].includes(modal.type) && (
        <>
          {batch && defaultDate < batch.date && (
            <Note tone="warning">这道菜于 {batch.date} 制作，请选择制作当天或之后的日期。</Note>
          )}
          {defaultDate > TODAY && (
            <Note tone="warning">
              {modal.entry
                ? "这条记录晚于今天，请更正为实际摄入日期。"
                : "未来的计划不能提前记为已吃。"}
            </Note>
          )}
          <label>
            餐次
            <select
              name="meal"
              defaultValue={
                modal.entry?.meal || modal.meal || state.recordContext?.meal || mealSlotNow()
              }
            >
              {["早餐", "午餐", "晚餐", "加餐"].map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </label>
          <label>
            份量依据
            <select
              name="quantityMethod"
              defaultValue={
                modal.entry?.quantityMethod ||
                modal.quantityMethod ||
                (pendingWeight && pending.quantityMethod) ||
                "估计"
              }
            >
              {batch && modal.entry?.quantityMethod?.startsWith("按本次制作") && (
                <option>{byWeight ? "按本次制作熟重分配" : "按本次制作等分估计"}</option>
              )}
              <option>称量</option>
              <option>包装标示份量</option>
              <option>估计</option>
            </select>
          </label>
          <div className="form-subtitle">{modal.name || modal.entry?.title}</div>
          {usesPortion ? (
            <>
              <PortionInput
                batch={batch}
                byWeight={byWeight}
                onUnit={setByWeight}
                value={portion}
                onChange={setPortion}
                available={available}
                label={`我吃了几份（这份配方共 ${servings} 份）`}
              />
              {mealPreview}
            </>
          ) : (
            <>
              {chooseFoods && <p className="muted">取消勾选的食品本次不计入，原组合不变。</p>}
              {items.map((i, idx) => {
                const food = i.snapshot || foodById[i.foodId];
                const name =
                  (items.length > 1 ? food.name : "吃了多少") + "（" + amountUnit(food) + "）";
                return (
                  <div key={idx} className={chooseFoods ? "form-grid" : undefined}>
                    {chooseFoods && (
                      <label className="check-row">
                        <input
                          type="checkbox"
                          checked={!excluded.includes(idx)}
                          onChange={(e) =>
                            setExcluded(
                              e.target.checked
                                ? excluded.filter((j) => j !== idx)
                                : [...excluded, idx],
                            )
                          }
                        />
                        计入{food.name}
                      </label>
                    )}
                    {!excluded.includes(idx) && (
                      <label>
                        {chooseFoods ? "用量（" + amountUnit(food) + "）" : name}
                        <input
                          type="number"
                          aria-label={name}
                          inputMode="decimal"
                          min="0"
                          max={Math.max(10000, modal.entry?.items[idx].grams || 0)}
                          step="any"
                          value={i.grams}
                          onChange={(e) =>
                            setItems(
                              items.map((x, j) =>
                                j === idx
                                  ? {
                                      ...x,
                                      grams: e.target.value === "" ? "" : Number(e.target.value),
                                    }
                                  : x,
                              ),
                            )
                          }
                          required
                        />
                      </label>
                    )}
                  </div>
                );
              })}
              {mealPreview}
            </>
          )}
        </>
      )}
      {["workoutDuration", "logWorkout", "editWorkout"].includes(modal.type) && (
        <>
          <p>
            {(modal.plan || modal.entry).date} · {(modal.plan || modal.entry).title}
            {modal.type === "workoutDuration" &&
              modal.entry.sets > 0 &&
              " · " + modal.entry.sets + " 组"}
          </p>
          <label>
            实际时长（分钟）
            <input
              name="duration"
              type="number"
              min="1"
              max="1440"
              defaultValue={modal.entry?.duration}
              required
            />
          </label>
          {modal.type !== "workoutDuration" && (
            <WorkoutSets
              prescription={modal.plan ? planTraining(modal.plan).moves : modal.entry.prescription}
              completedSets={modal.entry?.completedSets}
            />
          )}
        </>
      )}
      {modal.type === "activity" && (
        <>
          <label>
            活动名称
            <input name="title" defaultValue={modal.name || "散步"} maxLength="40" required />
          </label>
          <label>
            实际时长（分钟）
            <input name="duration" type="number" min="1" max="600" defaultValue="20" required />
          </label>
          <Note>不根据活动名称推算消耗热量。</Note>
        </>
      )}
      {linking && (
        <Note>
          {modal.entry.date} · {modal.entry.title} · {modal.entry.duration}
          分钟。关联后将完成所选安排，时长只计入一次。
        </Note>
      )}
      {(linking || activityOptions.length > 0) && (
        <label>
          关联同日自由活动安排
          <select key={activityDate} name="activityPlan" required={linking} defaultValue="">
            <option value="">{linking ? "请选择安排" : "不关联，单独记录"}</option>
            {activityOptions.map((p) => (
              <option key={p.id} value={p.id}>
                {p.time} · {p.title}
              </option>
            ))}
          </select>
        </label>
      )}
      {planForm && (
        <>
          <label>
            安排内容
            <input
              name="title"
              placeholder="例如：晚饭后散步"
              defaultValue={modal.entry?.title}
              required
              maxLength="80"
            />
          </label>
          <div className="form-grid">
            {!modal.entry && (
              <label>
                类型
                <select
                  name="type"
                  value={chosenType}
                  onChange={(e) => setChosenType(e.target.value)}
                >
                  <option value="habit">习惯</option>
                  <option value="workout">运动</option>
                  <option value="meal">饮食</option>
                </select>
              </label>
            )}
            <label>
              时间
              <input type="time" name="time" defaultValue={modal.entry?.time || "19:00"} required />
            </label>
          </div>
          {planType === "workout" && !modal.entry && (
            <label>
              使用的方案
              <select name="templateId">
                <option value="free">自由活动 · 手动记录</option>
                {state.demo && <option value="home-basic">居家基础练习 · 示例模板</option>}
              </select>
            </label>
          )}
          {planType === "workout" && !modal.entry?.training && (
            <label>
              预留分钟
              <input
                name="minutes"
                type="number"
                min="1"
                max="300"
                defaultValue={modal.entry?.minutes || ""}
                placeholder="可留空"
              />
            </label>
          )}
        </>
      )}
      {modal.type === "member" && (
        <>
          <Note>模拟家庭成员与权限，不建立真实账号或发送邀请。</Note>
          <label>
            称呼
            <input name="name" placeholder="例如：家人 B" maxLength="20" required />
          </label>
        </>
      )}
      {modal.type === "goal" && (
        <>
          <label>
            阶段目标
            <select name="goal" defaultValue={state.profile.goal}>
              {["减脂", "维持", "增肌塑形", "提高体能"].map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </label>
          <label>
            目标体重（千克）
            <input
              name="targetWeight"
              type="number"
              min="20"
              max="350"
              step="0.1"
              defaultValue={state.profile.targetWeight || ""}
            />
          </label>
          <GoalTargets state={state} />
        </>
      )}
      {modal.type === "report" && (
        <>
          <label>
            选择图片或 PDF
            <input
              name="file"
              type="file"
              onChange={(e) => {
                const file = e.target.files[0];
                setSelectedReport(
                  file
                    ? {
                        id: entryId.current,
                        name: file.name,
                        size: file.size,
                        type: file.type,
                        date: TODAY,
                        status: "未提取 · 待核对",
                      }
                    : null,
                );
              }}
              accept="image/png,image/jpeg,image/webp,application/pdf"
              required
            />
          </label>
          <label>
            备注
            <textarea name="note" placeholder="资料用途、已有医生说明等" maxLength="1000" />
          </label>
          <Note>原件保存在此浏览器，备份和同步时会包含原件。报告指标需手动录入。</Note>
          {selectedReport &&
            (selectedReport.size > 15 * 1024 * 1024 ? (
              <Note tone="warning">每份原件最多 15 MiB，请重新选择。</Note>
            ) : (
              <BackupCapacity state={state} added={selectedReport} />
            ))}
        </>
      )}
      <>
        {pendingId && !pending && <Note>待核对记录已变更，请关闭后重新选择。</Note>}
        {pending && (
          <Note>
            补全原记录：{pending.title} · {pending.amountText}
            {pending.quantityMethod && " · " + pending.quantityMethod}
            。请核对所选食品的品种、生熟状态和实际份量，确认后才计入营养，原始文字会保留。
          </Note>
        )}
        {pending && (
          <label className="check-row">
            <input type="checkbox" required />
            已核对食品对应关系与实际份量
          </label>
        )}
      </>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <div className="form-actions">
        <Btn kind="secondary" type="button" onClick={close}>
          取消
        </Btn>
        <Btn
          type="submit"
          disabled={busy || (isMeal && (!validMeal || Boolean(pendingId && !pending)))}
        >
          {busy ? "正在保存…" : "确认保存"}
        </Btn>
      </div>
    </form>
  );
}
