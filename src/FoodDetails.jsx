import { RecordContext } from "./DateInput";
import { checkLabels } from "./NutritionTrace";
import { nameStatus } from "./catalog-core.js";
import { amountUnit, revisionOf, nutrientLabels } from "./nutrition-core.js";
import { loadFood } from "./catalog";
import { tfdaStateSummary } from "./tfda-core.js";
import React, { useState, useEffect } from "react";
import portions from "./household-portions.json";
import { GramInput } from "./GramInput";
import { ArrowLeft, Plus } from "@phosphor-icons/react";
import { foodById, recipeById, totals, round } from "./model";
import { LABEL_SOURCE, findLabelFood, isLabelFoodId } from "./label-food.js";
import { LabelSource } from "./LabelFood";
import { RemoveRecord, UndoCorrection } from "./RecordRecovery";
import { Btn, Section, Empty, Note, Nutri, fmt, LinkOut } from "./ui";

function EnglishNameDetails({ translation: t }) {
  return (
    <details>
      <summary>
        英文名称
        {t.status === "needs-review" || t.sampleState?.untranslated?.length ? "（部分待核对）" : ""}
      </summary>
      <p lang="en">{t.name}</p>
      <p>
        {t.origin === "project-supplement"
          ? "项目补译，非官方英文名称。"
          : "来源英文附项目补充说明。"}
        尚未经过专业审校。
      </p>
      {t.sampleState?.untranslated?.length > 0 && (
        <p>未译样品状态（保留原文）：{t.sampleState.untranslated.join("、")}</p>
      )}
      {t.sampleState && t.sampleState.original === null && (
        <p lang="en">Sample state not specified by source.</p>
      )}
      <details>
        <summary>译名核对依据</summary>
        <p>译名版本：{t.version}</p>
        {t.notes.length > 0 && (
          <ul>
            {t.notes.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        )}
        {t.references.map((url) => (
          <div key={url}>
            <LinkOut href={url}>名称核对参考</LinkOut>
          </div>
        ))}
        <LinkOut href="/data/tfda/names-en.json">完整原文、补译与限定条件对照</LinkOut>
      </details>
    </details>
  );
}

function readView(key) {
  try {
    return JSON.parse(sessionStorage.getItem(key) || "null");
  } catch {
    return null;
  }
}

export function FoodDetail({ state, go, route, open, update, notify }) {
  const recordAt = route.indexOf("record"),
    revisionAt = route.indexOf("revision");
  const record = recordAt >= 0 ? state.meals.find((m) => m.id === route[recordAt + 1]) : null;
  const stored = record?.items[Number(route[route.indexOf("item") + 1])];
  const recipeAt = route.indexOf("recipe"),
    chatAt = route.indexOf("chat");
  const recipeId = route[recipeAt + 1];
  const recipe = recipeAt >= 0 ? state.customRecipes?.[recipeId] || recipeById[recipeId] : null;
  const chatKey = chatAt >= 0 ? decodeURIComponent(route[chatAt + 1]) : null;
  const draft = recipe
    ? state.recipeDrafts?.[recipe.id] || {
        servings: recipe.servings,
        ingredients: recipe.ingredients,
      }
    : null;
  const current = draft?.ingredients.find((i) => i.foodId === route[1]);
  const f =
    recordAt >= 0
      ? stored?.snapshot
      : current?.snapshot || findLabelFood(state, route[1]) || foodById[route[1]];
  const byLabel = f?.sourceId === LABEL_SOURCE,
    own = byLabel && !record && !recipe && state.customFoods.find((x) => x.id === f.id);
  const [loading, setLoading] = useState(!f),
    [loadError, setLoadError] = useState("");
  useEffect(() => {
    let active = true;
    if (!f && recordAt < 0 && !isLabelFoodId(route[1])) {
      loadFood(route[1])
        .then(() => {
          if (active) setLoading(false);
        })
        .catch((e) => {
          if (active) {
            setLoadError(e.message);
            setLoading(false);
          }
        });
    } else setLoading(false);
    return () => {
      active = false;
    };
  }, [route[1]]);
  const currentGrams = current
    ? round((current.grams * draft.servings) / recipe.servings, 2)
    : null;
  // A viewing preference for this browser tab, not part of the profile or backup.
  const viewKey =
      "youdu-food-view:" + state.profileId + "/" + route[1] + "/" + (recipe?.id || "standard"),
    saved = record ? null : readView(viewKey);
  const pending =
    !record &&
    !recipe &&
    state.recordContext?.pendingId &&
    state.pendingMeals.find((m) => m.id === state.recordContext.pendingId);
  const corrected = pending?.correctedAmount;
  const unit = amountUnit(f);
  const compatible = corrected?.unit === unit && corrected.value >= 0.1 && corrected.value <= 10000;
  const [mode, setMode] = useState(saved?.mode || (currentGrams != null ? "recipe" : "standard")),
    [override, setManual] = useState(null);
  // Wait for the actual food before comparing units. A later edit here takes
  // priority over the pending amount, including on the confirmation screen.
  const manual =
    override ??
    (corrected ? (compatible ? corrected.value : "") : (stored?.grams ?? saved?.manual ?? 100));
  const selectView = (nextMode, nextManual) => {
    setMode(nextMode);
    setManual(nextManual);
    if (record || corrected) return;
    try {
      sessionStorage.setItem(viewKey, JSON.stringify({ mode: nextMode, manual: nextManual }));
    } catch {
      // The view still works for this visit without saving the preference.
    }
  };
  if (loading) return <p role="status">正在读取食品原始数据…</p>;
  if (loadError)
    return (
      <Empty
        title={loadError}
        action={<Btn onClick={() => go("food/foods", state.recordContext)}>返回食品库重试</Btn>}
      />
    );
  if (!f && recordAt < 0 && isLabelFoodId(route[1]))
    return (
      <Empty
        title="这条自建食品已删除"
        text="吃过的记录不受影响。可以在食品营养页底部恢复。"
        action={<Btn onClick={() => go("food/foods", state.recordContext)}>回到食品营养</Btn>}
      />
    );
  if (!f || (revisionAt >= 0 && revisionOf(f) !== route[revisionAt + 1]))
    return (
      <Empty title="当前档案没有这条食品版本" text="没有自动换成其他版本；请返回原记录核对。" />
    );
  const grams = mode === "recipe" ? currentGrams : manual,
    n = grams === "" ? null : totals([{ foodId: f.id, grams, snapshot: f }]);
  const household = f.basisUnit === "ml" ? [] : portions.foods[f.id] || [],
    amounts = [
      ...(stored ? [{ label: "这次记录", grams: stored.grams }] : []),
      ...(f.basisUnit === "ml" && f.bottleMl
        ? [
            { label: "整瓶", grams: f.bottleMl },
            { label: "半瓶", grams: f.bottleMl / 2 },
          ]
        : []),
      ...(f.basisUnit !== "ml" && f.servingGrams
        ? [{ label: f.library ? "常见一份约" : "包装 1 份", grams: f.servingGrams }]
        : []),
      ...household,
    ];
  const chatRoute = "assistant" + (chatKey && chatKey !== "general" ? "/" + chatKey : "");
  return (
    <>
      <RecordContext state={state} />
      {record && (
        <button className="back-link" onClick={() => go("meal/" + record.id)}>
          返回这次摄入：{record.date} {record.meal}
        </button>
      )}
      <div className="workflow-actions">
        {chatKey && (
          <button className="back-link" onClick={() => go(chatRoute)}>
            <ArrowLeft />
            返回 AI 对话
          </button>
        )}
        {recipe ? (
          <button
            className="back-link"
            onClick={() =>
              go("recipe/" + recipe.id + (chatKey ? "/chat/" + encodeURIComponent(chatKey) : ""))
            }
          >
            <ArrowLeft />
            返回：{recipe.name}
          </button>
        ) : (
          <button className="back-link" onClick={() => go("food/foods", state.recordContext)}>
            <ArrowLeft />
            食品库
          </button>
        )}
      </div>
      <div className="page-heading">
        <div>
          <h1>{f.name}</h1>
          {f.sourceCode && !f.library ? (
            <p>{tfdaStateSummary(f.originalDescription)}</p>
          ) : (
            !f.translation && <p>{f.state}</p>
          )}
          {f.sourceLabel && <p className="source-pill">来源：{f.source}</p>}
          {f.translation?.status === "needs-review" && (
            <p className="source-pill">
              名称待核对：{f.translation.notes?.[0] || "请核对原文与实际食品"}
            </p>
          )}
          {f.englishTranslation?.identityWarning && (
            <p className="source-pill">{f.englishTranslation.identityWarning}</p>
          )}
        </div>
      </div>
      {recipe && (
        <div className="recipe-context">
          <strong>来自「{recipe.name}」</strong>
          <span>
            当前 {draft.servings} 人份配方使用{f.name} {currentGrams} {unit}
            。以下数值随你选择的查看基准变化。
          </span>
        </div>
      )}
      <div className="detail-columns">
        <Section
          title={mode === "recipe" ? "这份食材在菜谱中的营养贡献" : "食品营养成分"}
          sub={`原始基准：${f.basis} · ${n ? "当前按 " + grams + " " + unit + "换算" : "填写份量后计算营养"}`}
        >
          <div className="chips">
            {currentGrams != null && (
              <button
                className={mode === "recipe" ? "selected" : ""}
                onClick={() => selectView("recipe", manual)}
              >
                菜谱实际用量 {currentGrams} {unit}
              </button>
            )}
            <button
              className={mode === "standard" && manual === 100 ? "selected" : ""}
              onClick={() => selectView("standard", 100)}
            >
              标准 100 {unit}
            </button>
            {amounts.map((a) => (
              <button
                key={a.label}
                className={mode === "standard" && manual === a.grams ? "selected" : ""}
                onClick={() => selectView("standard", a.grams)}
              >
                {a.label} {a.grams} {unit}
              </button>
            ))}
          </div>
          {household.length > 0 && (
            <details className="inline-disclosure portion-source">
              <summary>这些重量从哪来</summary>
              <ul>
                {household.map((p) => (
                  <li key={p.label}>
                    {p.label}：{portions.sources[p.source].name}，原文“{p.original}”
                  </li>
                ))}
              </ul>
              {[...new Set(household.map((p) => p.source))].map((s) => (
                <LinkOut key={s} href={portions.sources[s].url}>
                  {portions.sources[s].name}
                </LinkOut>
              ))}
              <p className="muted">大小因品种和餐具而异，称过的以称量为准。</p>
            </details>
          )}
          {corrected && !compatible && (
            <p>
              原记录为 {pending.amountText}，请按{unit}重新填写实际用量。
            </p>
          )}
          <label className="food-weight">
            吃了多少
            <GramInput
              aria-label="食品份量"
              value={grams}
              unit={unit}
              onValue={(g) => selectView("standard", g)}
            />
            {unit}
          </label>
          {n && (
            <>
              <Nutri value={n} />
              <div className="facts-row">
                <span>膳食纤维</span>
                <strong>{n.fiber == null ? "缺失" : `${fmt(n.fiber, 1)} 克`}</strong>
              </div>
              <div className="facts-row">
                <span>钠</span>
                <strong>{n.sodium == null ? "缺失" : `${fmt(n.sodium, 1)} 毫克`}</strong>
              </div>
            </>
          )}
          <div className="workflow-actions">
            <Btn
              disabled={!(grams > 0)}
              onClick={() =>
                checkLabels(state, open, [{ foodId: f.id, grams, snapshot: f }], (_, items) =>
                  open("meal", {
                    quantityMethod: compatible ? pending.quantityMethod : undefined,
                    name: items[0].snapshot.name,
                    items,
                    date: state.recordContext?.date,
                    meal: state.recordContext?.meal,
                    // Someone adding a meal usually has another food to add.
                    backToSearch: !recipe && !chatKey && !record,
                  }),
                )
              }
            >
              <Plus size={18} />
              {recipe ? "单独记入一餐" : "记入" + (state.recordContext?.meal || "一餐")}
            </Btn>
          </div>
          {own && (
            <div className="workflow-actions">
              <button className="text-link" onClick={() => open("labelFood", { entry: own })}>
                按标签更正
              </button>
              <UndoCorrection kind="customFoods" record={own} update={update} notify={notify} />
              <RemoveRecord kind="customFoods" record={own} update={update} notify={notify} />
            </div>
          )}
          {recipe && <Note>此处只记录这项食材。整道菜请回到菜谱记录个人份量，避免重复计入。</Note>}
        </Section>
        <details className="panel food-source">
          <summary>{byLabel ? "标签原始数值" : "数据来源与译名说明"}</summary>
          {byLabel ? (
            <LabelSource food={f} />
          ) : (
            <div className="food-source-content">
              <p>{f.region || "美国历史数据；不代表中国同名食品"}</p>
              <p>
                版本：{revisionOf(f)} · {f.verification || "历史记录快照"}
              </p>
              <dl className="source-dl">
                <dt>机构</dt>
                <dd>{f.organization || "USDA FoodData Central"}</dd>
                <dt>数据集</dt>
                <dd>{f.dataset ? `${f.dataset} · ${f.version}` : "SR Legacy · 2018-04"}</dd>
                <dt>原始编号</dt>
                <dd>{f.sourceCode || f.fdcId}</dd>
                <dt>原始名称</dt>
                <dd>{f.originalName}</dd>
                {f.originalEnglishName !== undefined && (
                  <>
                    <dt>来源英文</dt>
                    <dd lang="en">{f.originalEnglishName || "来源未提供"}</dd>
                  </>
                )}
                {f.originalDescription && (
                  <>
                    <dt>样品原始描述</dt>
                    <dd>{f.originalDescription}</dd>
                  </>
                )}
                <dt>发布日期</dt>
                <dd>{f.publicationDate}</dd>
                <dt>本次提取</dt>
                <dd>{f.verifiedAt || "历史快照未记录核对日期"}</dd>
                <dt>使用许可</dt>
                <dd>{f.license || "CC0 1.0"}</dd>
              </dl>
              <LinkOut href={f.sourceUrl}>{f.library ? "查看原始来源" : "查看官方来源"}</LinkOut>
              {f.attribution && (
                <p>
                  {f.attribution} <LinkOut href={f.licenseUrl}>完整授权条款</LinkOut>
                </p>
              )}
              <Note>
                {f.identityNote ||
                  "中文是本项目提供的显示名称，原始英文与 FDC 编号决定食品身份。生熟、品种、部位和品牌不可直接互换。"}
              </Note>
              {f.translation && (
                <Section title="中文译名与核对状态" sub={nameStatus(f.translation)}>
                  <p>{f.translation.method}</p>
                  <p>
                    译名版本：{f.translation.version}。营养版本：{revisionOf(f)}。
                  </p>
                  {f.translation.notes.length ? (
                    <ul>
                      {f.translation.notes.map((note) => (
                        <li key={note}>{note}</li>
                      ))}
                    </ul>
                  ) : (
                    <p>
                      术语表未检出保留疑点；这不代表已经过逐条专业审核，记餐前仍需核对实际食物。
                    </p>
                  )}
                  <LinkOut href="/data/sr-legacy/names-zh.json">查看中文名称表与原文对应</LinkOut>
                </Section>
              )}
              {f.englishTranslation && <EnglishNameDetails translation={f.englishTranslation} />}
              {f.ingredients && (
                <Section
                  title="估算用料与每项食材的来源"
                  sub={`用料合计加水分变化后，成品约 ${fmt(f.finishedGrams, 0)} 克`}
                >
                  {f.ingredients.map((i) => (
                    <button
                      className="source-row"
                      key={i.foodId}
                      onClick={() => go("food-detail/" + i.foodId)}
                    >
                      <div>
                        <strong>
                          {i.name} · {fmt(i.grams, 1)} 克
                        </strong>
                        <p>
                          {i.foodId.startsWith("tfda-") ? "台湾食药署" : "美国农业部"} · 版本{" "}
                          {i.revision}
                        </p>
                      </div>
                      <span>查看来源 →</span>
                    </button>
                  ))}
                  <p>
                    {f.waterGrams < 0
                      ? `烹调中失去水分约 ${-f.waterGrams} 克。`
                      : `成品中另含水约 ${f.waterGrams} 克。`}
                  </p>
                </Section>
              )}
              <details>
                <summary>逐项营养字段与原始依据</summary>
                {Object.entries(nutrientLabels).map(([k, label]) => {
                  const field = f.fields?.[k];
                  return (
                    <div className="facts-row" key={k}>
                      <span>
                        {label}
                        <small>
                          {{
                            missing: "缺失",
                            estimated: "来源为估算/计算",
                            reported: "来源报告值",
                            "reported-zero": "来源报告为零",
                          }[field?.status] || "历史来源报告值"}
                        </small>
                      </span>
                      <span>
                        {fmt(f.nutrients[k], 2)}{" "}
                        {field?.unit || (k === "kcal" ? "KCAL" : k === "sodium" ? "MG" : "G")}
                        <small>
                          来源行 {field?.sourceRowId || "见原始数据"} · {field?.derivation}
                        </small>
                      </span>
                    </div>
                  );
                })}
                <a
                  href={f.evidenceUrl || "/data/food-evidence.json"}
                  target="_blank"
                  rel="noreferrer"
                >
                  本条食品所在原始数据摘录
                </a>
                <br />
                <a
                  href={f.manifestUrl || "/data/sr-legacy/manifest.json"}
                  target="_blank"
                  rel="noreferrer"
                >
                  完整库字段定义、来源与校验值
                </a>
              </details>
            </div>
          )}
        </details>
      </div>
    </>
  );
}
