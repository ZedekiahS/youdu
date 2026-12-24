import { buildBackupFile, checkBackupSize } from "./backup-file.js";
import { readBase64, decodeOriginal } from "./report-files.js";
import { LanSync } from "./LanSync";
import { OfflineLibraryStatus } from "./offline-library.js";
import { writeReportFiles, pendingReportWrites, retryReportWrites } from "./report-write.js";
import { recordFamilyPortion } from "./family-batches.js";
import { remainingServings } from "./workflows.js";
import { DateInput } from "./DateInput";
import React, { useState, useRef, useEffect } from "react";
import { Users, DownloadSimple, UploadSimple, UserCircle } from "@phosphor-icons/react";
import { initialState, uid, reportStore, profileWriter, STORE_KEY, TODAY } from "./model";
import { profileSnapshot, switchProfile, asNewProfile } from "./storage-core";
import { Btn, Section, Disclosure, Help, Note, Empty } from "./ui";
import { nav } from "./nav.js";
export function SettingsPage({ state, setState, getState, go, notify, update }) {
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [pending, setPending] = useState(0);
  const restoring = useRef(false);
  function checkPending() {
    try {
      setPending(pendingReportWrites(localStorage, STORE_KEY).length);
    } catch {
      setError("无法读取本机文件清理状态，请检查浏览器存储权限");
    }
  }
  useEffect(checkPending, []);
  async function cleanup() {
    setBusy(true);
    setError("");
    try {
      await profileWriter.withFiles(() =>
        retryReportWrites({ storage: localStorage, key: STORE_KEY, store: reportStore, getState }),
      );
      notify("已清理未保存的原件，现有报告保留");
    } catch (e) {
      setError("清理未完成：" + e.message);
    } finally {
      checkPending();
      setBusy(false);
    }
  }
  function create(ev) {
    ev.preventDefault();
    const f = Object.fromEntries(new FormData(ev.currentTarget)),
      next = initialState(false);
    next.profile = { ...next.profile, name: f.name, height: Number(f.height), goal: f.goal };
    next.recordingMode = f.mode;
    next.otherProfiles = { ...state.otherProfiles, [state.profileId]: profileSnapshot(state) };
    if (!setState(next)) return;
    notify("个人档案已创建，原档案保留");
    go("today");
  }
  async function backup() {
    // Record the export on the profile it came from, even if the user switches meanwhile.
    const owner = state.profileId;
    setBusy(true);
    setError("");
    try {
      const blob = await profileWriter.withFiles(() =>
          buildBackupFile(state, (id) => reportStore("get", id), readBase64),
        ),
        url = URL.createObjectURL(blob),
        a = document.createElement("a");
      a.href = url;
      a.download = "youdu-" + TODAY + ".backup.json";
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      update((s) => {
        const p = s.profileId === owner ? s : s.otherProfiles?.[owner];
        if (p) p.lastBackupAt = new Date().toISOString();
      });
      notify("已导出当前档案，含本地报告原件");
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  async function restore(ev) {
    const file = ev.target.files[0];
    if (!file || restoring.current) return;
    restoring.current = true;
    setBusy(true);
    setError("");
    try {
      const warning = await profileWriter.withFiles(async () => {
        checkBackupSize(file.size);
        const data = asNewProfile(JSON.parse(await file.text()), uid(), uid);
        const files = data.files.map(decodeOriginal);
        return writeReportFiles({
          files,
          operationId: uid(),
          storage: localStorage,
          key: STORE_KEY,
          store: reportStore,
          getState,
          persist: () =>
            setState((latest) => ({
              ...data.state,
              // An unreadable store shows a blank placeholder; do not keep it as a profile.
              otherProfiles: latest.loadError
                ? { ...latest.otherProfiles }
                : { ...latest.otherProfiles, [latest.profileId]: profileSnapshot(latest) },
            })),
        });
      });
      notify(warning || "已恢复为新档案，原有档案未覆盖");
    } catch (e) {
      setError("无法导入：" + e.message);
    } finally {
      restoring.current = false;
      checkPending();
      setBusy(false);
      ev.target.value = "";
    }
  }
  return (
    <>
      <div className="page-heading">
        <div>
          <h1>我的与隐私</h1>
          <p>
            {state.profile.name} · {state.demo ? "示例档案" : "本机个人档案"}
          </p>
        </div>
        <Btn onClick={() => go("body")}>身体资料与记录</Btn>
      </div>
      <Section title="全部功能" className="settings-modules">
        <div className="module-grid">
          {nav.map(([id, name, Icon]) => (
            <a key={id} href={"#/" + id}>
              <Icon size={24} />
              {name}
            </a>
          ))}
        </div>
      </Section>
      <div className="settings-layout">
        <div>
          <Section title="本机档案" sub="共用此浏览器的人可以切换档案">
            <div className="chips">
              <span className="current-profile">
                <UserCircle size={22} weight="duotone" />
                当前 · {state.profile.name}
              </span>
              {Object.entries(state.otherProfiles || {}).map(([id, p]) => (
                <button
                  key={id}
                  onClick={() => {
                    if (setState(switchProfile(state, id))) go("today");
                  }}
                >
                  {p.profile.name}
                </button>
              ))}
            </div>
          </Section>
          <Disclosure
            title="创建另一个个人档案"
            defaultOpen={state.demo}
            sub="新档案从空白开始，现有档案会保留"
          >
            <form className="form" onSubmit={create}>
              <div className="form-grid">
                <label>
                  称呼
                  <input name="name" required maxLength="30" />
                </label>
                <label>
                  身高（厘米）
                  <input name="height" type="number" min="80" max="250" step="0.1" required />
                </label>
                <label>
                  当前主目标
                  <select name="goal">
                    <option>减脂</option>
                    <option>维持</option>
                    <option>增肌塑形</option>
                    <option>提高体能</option>
                  </select>
                </label>
                <label>
                  记录方式（之后可切换）
                  <select name="mode">
                    <option>简单记录</option>
                    <option>详细记录</option>
                  </select>
                </label>
              </div>
              <Btn type="submit">创建并开始个人试用</Btn>
            </form>
          </Disclosure>
          <Section title="记录与隐私">
            <label className="form">
              记录方式
              <select
                value={state.recordingMode || "简单记录"}
                onChange={(e) =>
                  update((s) => {
                    s.recordingMode = e.target.value;
                  })
                }
              >
                <option>简单记录</option>
                <option>详细记录</option>
              </select>
            </label>
            <p>资料仅保存在此浏览器，请定期备份。</p>
            <Help title="数据使用与共享说明">
              <p>
                只有在“一句话记餐”里点“识别”时，才会把那句话、当时的日期时间和可能匹配的食品名称（含你自建的）经你的电脑发给你在电脑上设定的
                AI 服务（OpenAI、Claude 或
                DeepSeek，页面上会写明是哪家）。身体资料、报告和以往记录不会发送。跨设备只能通过备份文件或下方的局域网同步（经由你自己电脑上的预览服务器，不经过互联网服务）。
              </p>
              <p>
                家庭页仅代记明确选择的本次制作与份量，不展示报告和对话。同一浏览器中的档案不是安全账户隔离，共用设备的人仍可切换查看。
              </p>
            </Help>
            <label className="check-row">
              <input
                type="checkbox"
                checked={state.settings.ai}
                onChange={(e) =>
                  update((s) => {
                    s.settings.ai = e.target.checked;
                  })
                }
              />
              启用资料助手（演示）
            </label>
            <p className="muted">
              <OfflineLibraryStatus />
            </p>
            <button className="text-link" onClick={() => go("sources")}>
              查看资料来源
            </button>
          </Section>
        </div>
        <div>
          <Section
            className="backup-panel"
            title="可恢复备份"
            sub="仅导出当前档案，包含报告原件。导入时会新增档案，单个文件最多 120 MiB。"
          >
            <p>
              {state.lastBackupAt
                ? `上次导出：${state.lastBackupAt.slice(0, 10)}`
                : "这个档案还没有导出过备份。"}
            </p>
            <p className="muted">长期未访问时，浏览器可能清除本地资料。建议每两周导出一次。</p>
            <div className="workflow-actions">
              <Btn disabled={busy} onClick={backup}>
                <DownloadSimple size={18} />
                导出备份（含报告原件）
              </Btn>
              <label className="btn secondary file-picker">
                <UploadSimple size={18} />
                导入备份并核验
                <input
                  aria-label="导入有度备份"
                  type="file"
                  accept="application/json,.json"
                  disabled={busy}
                  onChange={restore}
                />
              </label>
            </div>
            {pending > 0 && (
              <div>
                <p>有未完成的文件清理；已保存的报告会保留。</p>
                <Btn kind="secondary" disabled={busy} onClick={cleanup}>
                  重试清理
                </Btn>
              </div>
            )}
            {error && <p role="alert">{error}</p>}
          </Section>
          <LanSync
            state={state}
            setState={setState}
            getState={getState}
            notify={notify}
            update={update}
          />
        </div>
      </div>
    </>
  );
}
export function FamilyPage({ state, update, go, notify, route }) {
  const [selected, setSelected] = useState(route[1] || state.batches[0]?.id || ""),
    [busy, setBusy] = useState(false),
    portionId = useRef(uid());
  const others = Object.entries(state.otherProfiles || {}).filter(([, p]) => !p.demo),
    batch = state.batches.find((b) => b.id === selected),
    available = batch ? remainingServings(state, batch.id) : 0;
  function portion(e) {
    e.preventDefault();
    if (busy) return;
    const f = Object.fromEntries(new FormData(e.currentTarget));
    setBusy(true);
    const ok = update((s) =>
      recordFamilyPortion(s, {
        member: f.member,
        batchId: selected,
        portion: Number(f.portion),
        date: f.date,
        meal: f.meal,
        id: portionId.current,
      }),
    );
    setBusy(false);
    if (ok) {
      notify("已记录家人的实际摄入，本次制作的份量已同步");
      go("batch/" + selected);
    }
  }
  return (
    <>
      <div className="page-heading">
        <h1>家庭协作</h1>
      </div>
      <Note>
        仅为已同意的家人记录。
        <details className="inline-disclosure">
          <summary>了解本机档案与共享范围</summary>
          本页只显示共餐信息，不展示其他档案的报告和对话。档案保存在同一浏览器，共用设备的人仍可从设置切换查看。
        </details>
      </Note>
      {!others.length ? (
        <section className="panel family-start">
          <Users size={46} weight="duotone" />
          <div>
            <h2>为家人记录同一锅菜</h2>
            <p>先为家人创建本机档案。做好一道菜后，按每个人实际吃的份量分别记录。</p>
          </div>
          <Btn onClick={() => go("settings")}>创建或切换档案</Btn>
        </section>
      ) : (
        <div className="family-layout">
          <Section title="家庭档案">
            {others.map(([id, p]) => (
              <div className="source-row" key={id}>
                <strong>{p.profile.name}</strong>
                <span>独立目标与记录</span>
              </div>
            ))}
            <Btn kind="secondary" onClick={() => go("settings")}>
              创建或切换档案
            </Btn>
          </Section>
          {!state.batches.length ? (
            <Empty
              title="先保存这次做好的菜"
              text="在菜谱中完成制作，核对实际用料和总份数，再为家人记录。"
              action={<Btn onClick={() => go("food/recipes")}>选择菜谱</Btn>}
            />
          ) : (
            <Section title="记录家人吃了多少" sub="确认吃过后再保存">
              <form className="form" onSubmit={portion}>
                <label>
                  记录到谁的档案
                  <select name="member">
                    {others.map(([id, p]) => (
                      <option key={id} value={id}>
                        {p.profile.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  这次做好的菜
                  <select
                    name="batch"
                    value={selected}
                    onChange={(e) => setSelected(e.target.value)}
                  >
                    {state.batches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.title} · {b.date} · 共 {b.servings} 份
                      </option>
                    ))}
                  </select>
                </label>
                <p>尚可记录 {available} 份</p>
                <div className="form-grid">
                  <label>
                    日期
                    <DateInput required name="date" min={batch?.date} max={TODAY} />
                  </label>
                  <label>
                    餐次
                    <select name="meal">
                      <option>早餐</option>
                      <option>午餐</option>
                      <option>晚餐</option>
                      <option>加餐</option>
                    </select>
                  </label>
                  <label>
                    实际吃了几份
                    <input
                      key={selected}
                      name="portion"
                      type="number"
                      min="0.01"
                      max={available}
                      step="0.01"
                      defaultValue={Math.min(1, available)}
                      required
                    />
                  </label>
                </div>
                <label className="check-row">
                  <input type="checkbox" required />
                  已经得到同意，并确认这是实际摄入
                </label>
                <Btn disabled={busy || available < 0.01}>保存这位成员的份量</Btn>
              </form>
            </Section>
          )}
        </div>
      )}
    </>
  );
}
