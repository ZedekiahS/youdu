import React, { useEffect, useState } from "react";
import { Camera, Image, Sparkle, X } from "@phosphor-icons/react";
import { STORE_KEY, TODAY, foodById, makeMeal, recipeById, recipes, totals, uid } from "./model";
import { loadCatalog, loadFood } from "./catalog";
import { findLabelFood, labelFoodEntries } from "./label-food.js";
import { amountUnit } from "./nutrition-core.js";
import { addMeal } from "./record-history.js";
import { callComputer, readCode, saveCode } from "./lan-client";
import {
  amountFor,
  applyPicks,
  candidatesFor,
  isRecipe,
  readMeal,
  recipeOf,
  recipePortion,
} from "./meal-sentence.js";
import { preparePhoto } from "./meal-photo.js";
import { DateInput } from "./DateInput";
import { mealSlotNow } from "./day-clock.js";
import { Btn, Help, Note, Nutri, Section, fmt } from "./ui";

const SKIP = "skip";
const PREPARING = "正在处理照片…";
// The sentence and its unsaved result stay in this browser tab, so looking up
// something else and coming back does not lose them.
function readDraft(key) {
  try {
    const draft = JSON.parse(sessionStorage.getItem(key)) || {};
    // A row that was still loading its food has to be chosen again.
    for (const row of draft.result?.rows || [])
      if (row.loading) Object.assign(row, { choice: "", loading: false });
    return draft;
  } catch {
    return {};
  }
}
function writeDraft(key, patch) {
  try {
    sessionStorage.setItem(key, JSON.stringify({ ...readDraft(key), ...patch }));
  } catch {
    // It still works, only without the copy.
  }
}
const ask = async (path, code, body) => {
  const response = await callComputer("/__youdu-ai/" + path, code, {
    ...(body && {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  });
  // An older preview server answers unknown paths with the page itself.
  return response.json().catch(() => {
    throw Object.assign(Error("电脑上的有度还是旧版本，请更新并重启预览服务器"), { status: 404 });
  });
};
export function MealSentence({ day, state, update, notify, go }) {
  const target = /^\d{4}-\d{2}-\d{2}$/.test(day) && day <= TODAY ? day : TODAY;
  const [code, setCode] = useState(readCode),
    [status, setStatus] = useState("checking"),
    [service, setService] = useState(null),
    draftKey = `youdu-meal-sentence:${STORE_KEY}:${state.profileId}`,
    [draft] = useState(() => readDraft(draftKey)),
    [text, setText] = useState(draft.text || ""),
    [photo, setPhoto] = useState(""),
    [busy, setBusy] = useState(""),
    [error, setError] = useState(""),
    [result, setResult] = useState(draft.result?.sentence === text.trim() ? draft.result : null);
  useEffect(() => writeDraft(draftKey, { result }), [result]);
  async function check(value = code) {
    setError("");
    try {
      const reply = await ask("status", value);
      setService(reply);
      setStatus(reply.ready ? "ready" : "key");
    } catch (e) {
      if (e.status === 401) saveCode("");
      setStatus(e.status === 401 ? "code" : e.status === 404 ? "none" : "offline");
      if (e.status !== 401 || value) setError(e.message);
    }
  }
  useEffect(() => {
    check();
  }, []);
  function submitCode(e) {
    e.preventDefault();
    const value = new FormData(e.currentTarget).get("code").trim();
    saveCode(value);
    setCode(value);
    check(value);
  }
  function changeInput(value) {
    setText(value);
    setResult(null);
    setError("");
    writeDraft(draftKey, { text: value, result: null, pending: null });
  }
  async function pickPhoto(e) {
    const input = e.target,
      file = input.files[0];
    if (!file) return;
    changeInput(text);
    setBusy(PREPARING);
    try {
      setPhoto(await preparePhoto(file));
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy("");
      // So that picking the same file again still counts as a change.
      input.value = "";
    }
  }
  // Fills in the food a row points at, and its amount in that food's own unit.
  async function choose(item, choice) {
    if (!choice || choice === SKIP || isRecipe(choice))
      return { ...item, choice, food: null, amount: item.grams ?? "" };
    const food = findLabelFood(state, choice) || (await loadFood(choice));
    return { ...item, choice, food, amount: amountFor(item, food) };
  }
  async function read(e) {
    e.preventDefault();
    if (busy) return;
    const id = uid();
    writeDraft(draftKey, { pending: id, result: null });
    setError("");
    setResult(null);
    setBusy(photo ? "正在看照片，可能要十几秒…" : "正在理解这句话…");
    try {
      const now = new Date(),
        sentence = text.trim();
      const entries = [...labelFoodEntries(state.customFoods), ...(await loadCatalog()).entries];
      const parsed = readMeal(
        await ask(photo ? "photo" : "meal", code, {
          provider: service.id,
          ...(photo && { photo: photo.slice(photo.indexOf(",") + 1) }),
          text: sentence,
          today: TODAY,
          weekday: "周" + "日一二三四五六"[now.getDay()],
          time: now.toTimeString().slice(0, 5),
        }),
        TODAY,
        target,
        mealSlotNow(now),
      );
      if (!parsed.items.length)
        throw Error(
          photo
            ? "照片里没有认出吃的，请换个角度重拍，或写上吃了什么"
            : "这句话里没有听出吃了什么，请写上食物和份量",
        );
      setBusy("正在从食品库里找对应食品…");
      let items = parsed.items.map((i) => ({
        ...i,
        options: candidatesFor(i.terms, entries, recipes),
      }));
      const searchable = items.some((i) => i.options.length);
      let warning = "";
      if (searchable)
        try {
          const picks = await ask("match", code, {
            provider: service.id,
            text: sentence,
            items: items.map((i) => ({
              name: i.name,
              candidates: i.options.map((o) => o.label),
            })),
          });
          items = applyPicks(items, picks);
        } catch (e) {
          warning = e.message + "。食物和份量已认出，请自己选择对应食品";
        }
      const rows = await Promise.all(
        items.map((i) =>
          choose(i, i.choice || "").catch(() => ({ ...i, choice: "", food: null, amount: "" })),
        ),
      );
      const found = {
        id,
        sentence,
        fromPhoto: !!photo,
        date: parsed.date,
        meal: parsed.meal,
        rows,
      };
      // A late answer after leaving the page must not overwrite newer input.
      if (readDraft(draftKey).pending === id)
        writeDraft(draftKey, { result: found, pending: null });
      setResult(found);
      setError(warning);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy("");
    }
  }
  const setRow = (index, row) =>
    setResult((r) => r && { ...r, rows: r.rows.map((x, i) => (i === index ? row : x)) });
  function changeAmount(index, row, amount) {
    // Keep the correction for another choice in this unit. The old estimate in
    // the other unit no longer describes the corrected portion.
    const volume = row.food?.basisUnit === "ml";
    setRow(index, {
      ...row,
      amount,
      grams: volume ? null : amount,
      ml: volume ? amount : null,
      estimated: false,
    });
  }
  async function change(index, choice) {
    const { id } = result,
      row = result.rows[index];
    setError("");
    setRow(index, { ...row, choice, food: null, loading: true });
    let next;
    try {
      next = { ...(await choose(row, choice)), loading: false };
    } catch (e) {
      next = { ...row, choice: "", food: null, loading: false };
      setError(e.message);
    }
    // A slower answer for an earlier choice must not replace the current one.
    setResult((r) =>
      r?.id === id && r.rows[index].choice === choice
        ? { ...r, rows: r.rows.map((x, i) => (i === index ? next : x)) }
        : r,
    );
  }
  const itemsOf = (row) =>
    row.loading || !row.choice || row.choice === SKIP || !(Number(row.amount) > 0)
      ? []
      : isRecipe(row.choice)
        ? recipePortion(recipeOf(row.choice, recipeById), Number(row.amount)).map((i) => ({
            ...i,
            snapshot: foodById[i.foodId],
          }))
        : [{ foodId: row.choice, grams: Number(row.amount), snapshot: row.food }];
  const rows = result?.rows || [],
    matched = rows.filter((r) => r.choice && r.choice !== SKIP),
    waiting = rows.filter((r) => !r.choice);
  function save(e) {
    e.preventDefault();
    const { id, date, meal, sentence, fromPhoto } = result,
      quantityMethod = new FormData(e.currentTarget).get("quantityMethod");
    if (!date || date > TODAY) return setError("请核对日期");
    const ok = update((s) => {
      if (matched.length) {
        const added = addMeal(s, {
          ...makeMeal(
            matched
              .map((r) => r.name)
              .join("、")
              .slice(0, 100),
            matched.flatMap(itemsOf),
            meal,
            date,
          ),
          id,
          quantityMethod,
        });
        if (!added) throw Error("这一餐已经保存过了");
      }
      waiting.forEach((r, i) =>
        s.pendingMeals.push({
          id: `${id}-${i}`,
          ownerId: s.profileId,
          title: r.name,
          date,
          meal,
          amountText: r.amountText,
          note: sentence || "拍照记餐，照片没有保存",
          source: fromPhoto ? "AI 从照片认出；营养待核对" : "用户原始文字；营养待核对",
          createdAt: new Date().toISOString(),
        }),
      );
      if (waiting.length) s.completeness[date] = "partial";
    });
    if (!ok) return;
    writeDraft(draftKey, { text: "", result: null });
    setResult(null);
    setText("");
    setPhoto("");
    setError("");
    notify(waiting.length ? `已保存，其中 ${waiting.length} 项留作待核对` : "已保存到饮食日记");
    go("food/diary/" + date);
  }
  return (
    <Section
      title="拍照或一句话记餐"
      sub={`由 ${service?.name || "AI"} 认出食物和份量，你核对后才保存`}
    >
      {status === "checking" ? (
        <p role="status" className="muted">
          正在连接电脑…
        </p>
      ) : status === "none" ? (
        <p className="muted">
          用电脑运行 npm run preview:lan，再从它显示的地址打开有度，就可以在这里使用。
        </p>
      ) : status === "code" ? (
        <form className="form" onSubmit={submitCode}>
          <label>
            同步码（电脑运行预览服务器时显示的 6 位数字）
            <input name="code" inputMode="numeric" pattern="\d{6}" defaultValue={code} required />
          </label>
          <Btn type="submit" kind="secondary">
            连接
          </Btn>
        </form>
      ) : status === "key" ? (
        <>
          <p>
            {service.problem}。把项目文件夹里的 .env.example 复制成
            .env，按里面的说明填好后点下面的按钮。
          </p>
          <Btn kind="secondary" onClick={() => check()}>
            我填好了
          </Btn>
        </>
      ) : status === "offline" ? (
        <Btn kind="secondary" onClick={() => check()}>
          重新连接
        </Btn>
      ) : (
        <form className="form" onSubmit={read}>
          {photo ? (
            <div className="meal-photo">
              <img src={photo} alt="要识别的饭菜照片" />
              <div>
                <p>
                  点“识别”后，这张照片会发给 {service.name}
                  。留意画面里有没有人脸、单据等不想发送的内容。
                </p>
                <Btn
                  kind="secondary"
                  type="button"
                  disabled={!!busy}
                  onClick={() => {
                    changeInput(text);
                    setPhoto("");
                  }}
                >
                  <X size={18} />
                  移除照片
                </Btn>
              </div>
            </div>
          ) : service.photo ? (
            <div className="photo-pickers">
              {[
                ["拍照", Camera, "environment"],
                ["选照片", Image],
              ].map(([name, Icon, capture]) => (
                <span key={name} className={`btn secondary file-picker ${capture ? "camera" : ""}`}>
                  <Icon size={18} />
                  {name}
                  <input
                    type="file"
                    accept="image/*"
                    capture={capture}
                    aria-label={name}
                    disabled={!!busy}
                    onChange={pickPhoto}
                  />
                </span>
              ))}
            </div>
          ) : (
            <p className="muted">重启电脑上的预览服务器后，这里可以拍照记餐。</p>
          )}
          <label>
            {photo ? "补充说明（可不填）" : "吃了什么、吃了多少"}
            <textarea
              value={text}
              disabled={!!busy}
              onChange={(e) => changeInput(e.target.value)}
              maxLength="500"
              rows="2"
              placeholder={
                photo
                  ? "例如：两个人分着吃，我吃了一半；米饭没吃完"
                  : "例如：中午吃了一碗米饭、半盘番茄炒蛋，喝了一杯豆浆"
              }
              required={!photo}
            />
          </label>
          {target !== TODAY && <p className="muted">没写日期时，记到 {target}。</p>}
          <Btn type="submit" disabled={!!busy || (!photo && !text.trim())}>
            <Sparkle size={18} />
            {busy && busy !== PREPARING ? "识别中…" : "识别"}
          </Btn>
        </form>
      )}
      {busy && <p role="status">{busy}</p>}
      {error && <p role="alert">{error}</p>}
      {result && (
        <form className="form meal-sentence" aria-label="核对这一餐" onSubmit={save}>
          <div className="form-grid">
            <label>
              日期
              <DateInput
                defaultValue={result.date}
                max={TODAY}
                onChange={(e) => {
                  const date = e.target.value;
                  setResult((r) => ({ ...r, date }));
                }}
                required
              />
            </label>
            <label>
              餐次
              <select
                value={result.meal}
                onChange={(e) => {
                  const meal = e.target.value;
                  setResult((r) => ({ ...r, meal }));
                }}
              >
                {["早餐", "午餐", "晚餐", "加餐"].map((m) => (
                  <option key={m}>{m}</option>
                ))}
              </select>
            </label>
          </div>
          {result.fromPhoto && (
            <Note>从照片估计重量，误差可能不小，油和酱料也看不准。请按实际吃的量修改。</Note>
          )}
          {rows.map((row, index) => {
            const items = itemsOf(row),
              kcal = items.length ? totals(items).kcal : null;
            return (
              <fieldset key={index}>
                <legend>
                  {row.name}
                  <small>
                    {row.amountText}
                    {row.estimated && " · 重量为 AI 估计"}
                  </small>
                </legend>
                <label>
                  对应食品
                  <select
                    aria-label={row.name + "对应的食品"}
                    value={row.choice}
                    onChange={(e) => change(index, e.target.value)}
                  >
                    <option value="">没有对应的，留作待核对</option>
                    {row.options.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.label}
                      </option>
                    ))}
                    <option value={SKIP}>不记这一项</option>
                  </select>
                </label>
                {row.loading && <p role="status">正在读取食品资料…</p>}
                {!row.loading && row.choice && row.choice !== SKIP && (
                  <label>
                    吃了多少（{amountUnit(row.food)}）
                    <input
                      aria-label={row.name + "的份量"}
                      type="number"
                      min="0.1"
                      max="10000"
                      step="any"
                      value={row.amount}
                      placeholder={`请填写实际${amountUnit(row.food)}数`}
                      onChange={(e) => changeAmount(index, row, e.target.value)}
                      required
                    />
                  </label>
                )}
                {items.length > 0 && (
                  <p className="muted">
                    {kcal == null ? "热量缺失" : `约 ${fmt(kcal)} 千卡`}
                    {isRecipe(row.choice) && "，按菜谱用料比例计算，未计烹调损耗"}
                  </p>
                )}
              </fieldset>
            );
          })}
          <label>
            份量依据
            <select name="quantityMethod" defaultValue="估计">
              <option>称量</option>
              <option>包装标示份量</option>
              <option>估计</option>
            </select>
          </label>
          {matched.length > 0 && <Nutri value={totals(matched.flatMap(itemsOf))} detailed />}
          {waiting.length > 0 && (
            <Note>{waiting.length} 项没有对应食品，会留作待核对，不计入营养。</Note>
          )}
          <div className="workflow-actions">
            <Btn
              type="submit"
              disabled={rows.some((r) => r.loading) || (!matched.length && !waiting.length)}
            >
              确认保存
            </Btn>
            <Btn kind="secondary" type="button" onClick={() => setResult(null)}>
              放弃
            </Btn>
          </div>
        </form>
      )}
      <Help title="会发送什么">
        点“识别”时，你写的话、选的照片、当前日期时间，以及食品库里可能匹配的食品名称（包括你自建的食品）会经你的电脑发给
        {service?.name || "你在电脑上设定的 AI 服务"}
        。身体资料、报告和以往记录不会发送。{service?.privacy}
        {service?.photo}
        照片发送前会缩小，并去掉拍摄地点等信息；有度不保存照片，识别后离开页面就没有了。
        热量和营养数值全部取自食品库，不由 AI 给出。
      </Help>
    </Section>
  );
}
