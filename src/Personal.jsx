import {
  buildBackupFile,
  backupEstimate,
  buildVolumes,
  readBackupFiles,
  MAX_BACKUP_BYTES,
} from "./backup-file.js";
import { BackupCapacity, downloadFile } from "./BackupControls";
import { readBase64, decodeOriginal } from "./report-files.js";
import { LanSync } from "./LanSync";
import { ProfileList } from "./ProfileList";
import { localDate } from "./day-clock.js";
import { OfflineLibraryStatus } from "./offline-library.js";
import { writeReportFiles, pendingReportWrites, retryReportWrites } from "./report-write.js";
import { recordFamilyPortion } from "./family-batches.js";
import { cookedPortion, gramsForServings, portionItems, remainingServings } from "./workflows.js";
import { PortionInput } from "./PortionInput";
import { DateInput } from "./DateInput";
import React, { useState, useRef, useEffect } from "react";
import { Users, DownloadSimple, UploadSimple } from "@phosphor-icons/react";
import { initialState, uid, reportStore, profileWriter, STORE_KEY, TODAY, totals } from "./model";
import { profileSnapshot, switchProfile, asNewProfile } from "./storage-core";
import { Btn, Section, Disclosure, Help, Note, Empty, Nutri } from "./ui";
import { nav } from "./nav.js";
import { mealSlotNow } from "./day-clock.js";
export function SettingsPage({ state, setState, getState, go, notify, update, open }) {
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [pending, setPending] = useState(0);
  const restoring = useRef(false);
  const lastBackup = state.lastBackupAt && new Date(state.lastBackupAt);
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
    next.otherProfiles = { ...state.otherProfiles, [state.profileId]: profileSnapshot(state) };
    if (!setState(next)) return;
    notify("个人档案已创建，原档案保留");
    go("today");
  }
  async function backup(owner = state.profileId) {
    // Record the export on the profile it came from, even if the user switches meanwhile.
    const profile = owner === state.profileId ? state : switchProfile(state, owner);
    setBusy(true);
    setError("");
    try {
      const exported = new Date();
      const exportedAt = exported.toISOString();
      const prefix =
        "youdu-" +
        localDate(exported) +
        "-" +
        exported.toTimeString().slice(0, 8).replaceAll(":", "");
      const markExported = () =>
        update((s) => {
          const p = s.profileId === owner ? s : s.otherProfiles?.[owner];
          if (p) p.lastBackupAt = exportedAt;
        });
      const original = (id) => reportStore("get", id);
      const { bytes, unknown } = backupEstimate(profile);
      if (bytes > MAX_BACKUP_BYTES || unknown) {
        const setId = uid();
        const parts = await profileWriter.withFiles(() =>
          buildVolumes(profile, original, { setId }),
        );
        open("backupVolumes", {
          name: profile.profile.name,
          parts,
          prefix: prefix + "-" + setId.slice(0, 8),
          confirm: markExported,
        });
      } else {
        const blob = await profileWriter.withFiles(() =>
          buildBackupFile(profile, original, readBase64),
        );
        downloadFile(blob, prefix + ".backup.json");
        if (markExported()) notify(`已导出“${profile.profile.name}”，含本地报告原件`);
      }
    } catch (e) {
      setError(e.message);
      notify("备份没有导出：" + e.message);
    } finally {
      setBusy(false);
    }
  }
  async function restore(ev) {
    const selected = [...ev.target.files];
    if (!selected.length || restoring.current) return;
    restoring.current = true;
    setBusy(true);
    setError("");
    try {
      const warning = await profileWriter.withFiles(async () => {
        const data = asNewProfile(await readBackupFiles(selected), uid(), uid);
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
          {state.demo && <p>{state.profile.name} · 示例档案</p>}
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
          <ProfileList
            state={state}
            setState={setState}
            getState={getState}
            update={update}
            go={go}
            notify={notify}
            backup={backup}
            busy={busy}
          />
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
              </div>
              <Btn type="submit">{state.demo ? "创建并开始个人试用" : "创建档案"}</Btn>
            </form>
          </Disclosure>
          <Section title="记录与隐私">
            <p>资料仅保存在此浏览器，请定期备份。</p>
            <Help title="数据使用与共享说明">
              <p>
                记餐时，只有点“识别”才会通过你的电脑把文字、照片、当前日期时间和公共食品与内置菜谱的候选名称发给页面标明的
                AI
                服务。自建食品、我的配方和已做好的菜只在本机匹配。身体资料、报告和以往记录不会发送给
                AI。
              </p>
              <p>换设备时可导入备份，或通过自己的电脑在局域网内同步。两种方式都会传递报告原件。</p>
              <p>家庭页只显示共餐信息，不展示报告和对话。共用浏览器的人仍可切换档案查看记录。</p>
            </Help>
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
              {lastBackup && Number.isFinite(lastBackup.getTime())
                ? `上次导出：${localDate(lastBackup)} ${lastBackup.toTimeString().slice(0, 8)}`
                : "这个档案还没有导出过备份。"}
            </p>
            <p className="muted">长期未访问时，浏览器可能清除本地资料。建议每两周导出一次。</p>
            <BackupCapacity state={state} />
            <p className="muted">可导入一份 JSON，或一次选中同一组的全部 .youdu 分卷。</p>
            <div className="workflow-actions">
              <Btn disabled={busy} onClick={() => backup()}>
                <DownloadSimple size={18} />
                导出备份（含报告原件）
              </Btn>
              <label className="btn secondary file-picker">
                <UploadSimple size={18} />
                导入备份并核验
                <input
                  aria-label="导入有度备份"
                  type="file"
                  accept="application/json,.json,.youdu,application/x-youdu-volume"
                  multiple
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
  const [selected, setSelected] = useState(() => {
      if (route[1]) return route[1];
      const newest = state.batches
        .slice()
        .sort((a, b) => a.date.localeCompare(b.date))
        .reverse();
      const next = newest.find((b) => b.date <= TODAY && remainingServings(state, b.id) > 0);
      return (next || newest[0])?.id || "";
    }),
    [useGrams, setUseGrams] = useState(true),
    [input, setInput] = useState(null),
    [busy, setBusy] = useState(false),
    portionId = useRef(uid());
  const others = Object.entries(state.otherProfiles || {}).filter(([, p]) => !p.demo),
    batch = state.batches.find((b) => b.id === selected),
    left = batch ? remainingServings(state, batch.id) : 0,
    byWeight = Boolean(batch?.cookedGrams && useGrams),
    available = byWeight ? gramsForServings(batch, left) : left,
    value = input ?? (byWeight ? "" : Math.min(1, available)),
    amount = Number(value),
    valid = amount > 0 && amount <= available;
  function portion(e) {
    e.preventDefault();
    if (busy || !valid) return;
    const f = Object.fromEntries(new FormData(e.currentTarget));
    setBusy(true);
    const ok = update((s) =>
      recordFamilyPortion(s, {
        member: f.member,
        batchId: selected,
        ...(byWeight ? { grams: amount } : { portion: amount }),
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
                    onChange={(e) => {
                      setSelected(e.target.value);
                      setUseGrams(true);
                      setInput(null);
                    }}
                  >
                    {state.batches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.title} · {b.date} · 共 {b.servings} 份
                        {b.cookedGrams ? " · 熟重 " + b.cookedGrams + " 克" : ""}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="form-grid">
                  <label>
                    日期
                    <DateInput required name="date" min={batch?.date} max={TODAY} />
                  </label>
                  <label>
                    餐次
                    <select name="meal" defaultValue={mealSlotNow()}>
                      <option>早餐</option>
                      <option>午餐</option>
                      <option>晚餐</option>
                      <option>加餐</option>
                    </select>
                  </label>
                </div>
                <PortionInput
                  batch={batch}
                  byWeight={byWeight}
                  onUnit={setUseGrams}
                  value={value}
                  onChange={setInput}
                  available={available}
                  label="实际吃了几份"
                />
                {valid && (
                  <Nutri
                    value={totals(
                      byWeight ? cookedPortion(batch, amount).items : portionItems(batch, amount),
                    )}
                    detailed
                  />
                )}
                <label className="check-row">
                  <input type="checkbox" required />
                  已经得到同意，并确认这是实际摄入
                </label>
                <Btn disabled={busy || !valid}>保存这位成员的份量</Btn>
              </form>
            </Section>
          )}
        </div>
      )}
    </>
  );
}
