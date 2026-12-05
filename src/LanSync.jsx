import React, { useEffect, useState } from "react";
import { buildBackupFile } from "./backup-file.js";
import { writeReportFiles } from "./report-write.js";
import { readBase64, decodeOriginal } from "./report-files.js";
import { acknowledgeUpload, mergeProfiles, markSynced } from "./sync-merge.js";
import { allocatedServings } from "./workflows.js";
import { batchReservations } from "./batch-portions.js";
import { finishReportDeletion } from "./report-management.js";
import { profileSnapshot, validateBackup } from "./storage-core.js";
import { profileWriter, reportStore, STORE_KEY, SANDBOX, uid } from "./model";
import { Btn, Section, Help, Note } from "./ui";

const CODE_KEY = "youdu-sync-code",
  BASE = "/__youdu-sync/";
const readCode = () => {
  try {
    return localStorage.getItem(CODE_KEY) || "";
  } catch {
    return "";
  }
};
const deviceName = () =>
  /iPhone|iPad/.test(navigator.userAgent)
    ? "iPhone/iPad"
    : /Android/.test(navigator.userAgent)
      ? "Android"
      : "电脑";
async function call(path, code, options = {}) {
  let response;
  try {
    response = await fetch(BASE + path + (SANDBOX ? "?space=qa" : ""), {
      ...options,
      cache: "no-store",
      headers: { "x-youdu-sync-code": code, ...(options.headers || {}) },
    });
  } catch {
    throw Error("连不上电脑。请确认电脑正在运行预览服务器，且手机和电脑在同一 Wi-Fi");
  }
  if (response.ok) return response;
  const detail = await response.json().catch(() => null);
  const error = Error(
    response.status === 404 && !detail
      ? "这个地址没有同步服务。请用电脑上 npm run preview:lan 提供的地址打开"
      : detail?.error || "同步失败（" + response.status + "）",
  );
  error.status = response.status;
  throw error;
}
const newReports = (local, merged) =>
  merged.reports.filter((r) => !local.reports.some((x) => x.id === r.id));

export function LanSync({ state, setState, getState, notify, update }) {
  const [code, setCode] = useState(readCode),
    [status, setStatus] = useState("checking"),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [remote, setRemote] = useState([]);
  async function check(value = code) {
    setError("");
    try {
      await call("status", value);
      setStatus("ready");
      const list = await (await call("profiles", value)).json();
      setRemote(Array.isArray(list) ? list : []);
    } catch (e) {
      setStatus(e.status === 401 ? "code" : e.status === 404 ? "none" : "offline");
      if (e.status !== 401 || value) setError(e.message);
    }
  }
  useEffect(() => {
    check();
  }, []);
  function saveCode(e) {
    e.preventDefault();
    const value = new FormData(e.currentTarget).get("code").trim();
    try {
      localStorage.setItem(CODE_KEY, value);
    } catch {
      // Keep it for this page only.
    }
    setCode(value);
    check(value);
  }
  // Sends profile `owner` as it is now, on top of the computer's copy
  // `version` (the one this device just took in). If another device stored a
  // newer copy meanwhile, the computer answers 409 and nothing is replaced.
  // Shared batches carry only meal identifiers, portion counts and change times.
  async function upload(owner, version, client) {
    const latest = getState(),
      p = latest.profileId === owner ? latest : latest.otherProfiles?.[owner];
    if (!p) throw Error("这个档案已不在本机，未发送");
    const profiles = [latest, ...Object.values(latest.otherProfiles || {})];
    const snapshot = (profile) => {
      const copy = profileSnapshot(profile);
      delete copy.syncPendingUploads;
      for (const b of copy.batches) Object.assign(b, batchReservations(b, profiles, { owner }));
      return copy;
    };
    const blob = await buildBackupFile(p, (id) => reportStore("get", id), readBase64, {
      snapshot,
      extra: { device: deviceName() },
    });
    const water = { ...p.water },
      corrections = Object.fromEntries(
        Object.keys(p.waterCorrected || {}).map((day) => [
          day,
          p.syncStamps?.["water:" + day] || "",
        ]),
      );
    // A request from this same base version could still be in flight. Retain
    // its water snapshot until the relay advances beyond that version.
    const pending = (p.syncPendingUploads || []).filter((item) => item.version === version);
    let attempt = pending.find(
      (item) =>
        JSON.stringify(item.water) === JSON.stringify(water) &&
        JSON.stringify(item.corrections) === JSON.stringify(corrections),
    );
    if (!attempt) {
      attempt = { id: uid(), version, water, corrections };
      pending.push(attempt);
    }
    if (
      !update((s) => {
        const profile = s.profileId === owner ? s : s.otherProfiles?.[owner];
        if (!profile) throw Error("这个档案已不在本机");
        profile.syncPendingUploads = pending;
      })
    )
      throw Error("未能保存本机同步进度，请重试");
    await call("profiles/" + encodeURIComponent(owner), code, {
      method: "PUT",
      headers: {
        "content-type": "application/json",
        "x-youdu-base": version,
        "x-youdu-client": client,
        "x-youdu-upload": attempt.id,
      },
      body: blob,
    });
    return attempt.id;
  }
  async function run(task) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const message = await profileWriter.withFiles(task);
      notify(message);
      await check();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  // Pull this profile from the computer, merge, save, then send the merged copy
  // back. When another device stored its copy in between, start over from that
  // copy (the local merge is already saved, so nothing is counted twice).
  const syncNow = () =>
    run(async () => {
      const owner = getState().profileId;
      for (let attempt = 0; ; attempt++) {
        try {
          return await syncOnce(owner);
        } catch (e) {
          if (e.status !== 409 || attempt >= 3) throw e;
        }
      }
    });
  async function syncOnce(owner) {
    const latest = getState(),
      base = latest.profileId === owner ? latest : null;
    if (!base) throw Error("同步期间切换了档案；已同步的部分已保存，请切回该档案再同步一次");
    if (base.loadError) throw Error("本机档案读取失败，暂不能同步");
    if (base.reportDeletions?.length) throw Error("请先在身体资料中完成原件删除，再同步");
    let text = null,
      receipt = null,
      version = "none";
    const clientKey = STORE_KEY + "-sync-client";
    const client = localStorage.getItem(clientKey) || uid();
    localStorage.setItem(clientKey, client);
    try {
      const response = await call("profiles/" + encodeURIComponent(owner), code, {
        headers: { "x-youdu-client": client },
      });
      version = response.headers.get("x-youdu-version") || "none";
      receipt = response.headers.get("x-youdu-receipt");
      text = await response.text();
    } catch (e) {
      if (e.status !== 404) throw e;
    }
    let summary = "电脑上还没有这个档案，已发送本机记录";
    if (text) {
      const data = validateBackup(JSON.parse(text));
      const local = profileSnapshot(base);
      acknowledgeUpload(local, receipt);
      const { state: merged, counts } = mergeProfiles(
        local,
        data.state,
        undefined,
        Object.values(base.otherProfiles || {}),
      );
      // Shared batches: all profiles on this device plus other devices' family
      // portions must still fit in what was cooked.
      const together = { ...merged, otherProfiles: base.otherProfiles };
      for (const b of merged.batches) {
        const total = allocatedServings(together, b) + (b.reservedPortions || 0);
        if (total > b.servings + 0.000001)
          throw Error(
            `“${b.title || "这次制作"}”在两台设备上一共记了 ${Number(total.toFixed(2))} 份，超过做好的 ${b.servings} 份。请先在其中一台更正或删除多记的份量，再同步；两边资料都没有改动`,
          );
      }
      const incoming = newReports(base, merged).map((r) =>
        decodeOriginal(data.files.find((f) => f.id === r.id)),
      );
      const dropped = base.reports.filter((r) => !merged.reports.some((x) => x.id === r.id));
      const warning = await writeReportFiles({
        files: incoming,
        operationId: uid(),
        storage: localStorage,
        key: STORE_KEY,
        store: reportStore,
        getState,
        persist: () => {
          if (getState() !== base) throw Error("同步期间有新的修改，请再点一次同步");
          // Reports the other device deleted for good go through the usual
          // deletion request, so a failed blob delete can be retried.
          return setState((now) => ({
            ...merged,
            reportDeletions: [
              ...(now.reportDeletions || []),
              ...dropped.map((r) => ({ id: r.id, name: r.name })),
            ],
            activeWorkout: now.activeWorkout,
            otherProfiles: now.otherProfiles,
          }));
        },
      });
      for (const r of dropped) {
        await reportStore("delete", r.id);
        update((s) => finishReportDeletion(s, owner, r.id));
      }
      summary =
        (counts.added || counts.updated || counts.removed
          ? `已合并：新增 ${counts.added} 条，更新 ${counts.updated} 条，移除 ${counts.removed} 条`
          : "两边记录一致") + (warning ? "；" + warning : "");
    }
    // Only a confirmed upload moves the starting point for the next merge.
    const sent = await upload(owner, version, client);
    if (
      !update((s) => {
        const p = s.profileId === owner ? s : s.otherProfiles?.[owner];
        if (p) acknowledgeUpload(p, sent);
      })
    )
      throw Error("电脑已收到副本，本机尚未确认，请再同步一次");
    return summary;
  }
  const take = (entry) =>
    run(async () => {
      const text = await (await call("profiles/" + encodeURIComponent(entry.id), code)).text();
      const data = validateBackup(JSON.parse(text));
      const known = getState();
      if (known.profileId === entry.id || known.otherProfiles?.[entry.id])
        throw Error("本机已有这个档案，请切换到它再同步");
      const added = markSynced(data.state);
      const warning = await writeReportFiles({
        files: data.files.map(decodeOriginal),
        operationId: uid(),
        storage: localStorage,
        key: STORE_KEY,
        store: reportStore,
        getState,
        persist: () =>
          setState((latest) => ({
            ...added,
            otherProfiles: latest.loadError
              ? { ...latest.otherProfiles }
              : { ...latest.otherProfiles, [latest.profileId]: profileSnapshot(latest) },
          })),
      });
      return warning || `已把“${entry.name}”加到本机并切换过去，之后可在两台设备间同步`;
    });
  const known = new Set([state.profileId, ...Object.keys(state.otherProfiles || {})]),
    newcomers = remote.filter((r) => !known.has(r.id)),
    mine = remote.find((r) => r.id === state.profileId);
  return (
    <Section title="局域网同步" sub="手机和电脑在同一 Wi-Fi 时，合并同一个档案的记录">
      {status === "none" ? (
        <p className="muted">
          用电脑运行 npm run preview:lan，再从它显示的地址打开有度，就可以在这里同步。
        </p>
      ) : status === "code" || !code ? (
        <form className="form" onSubmit={saveCode}>
          <label>
            同步码（电脑运行预览服务器时显示的 6 位数字）
            <input name="code" inputMode="numeric" pattern="\d{6}" defaultValue={code} required />
          </label>
          <Btn type="submit" kind="secondary">
            连接
          </Btn>
        </form>
      ) : (
        <>
          <p>
            {state.lastSyncAt
              ? `上次同步：${new Date(state.lastSyncAt).toLocaleString("zh-CN")}`
              : "这个档案还没有同步过。"}
            {mine && ` 电脑上的副本来自${mine.device || "另一台设备"}。`}
          </p>
          <div className="workflow-actions">
            <Btn disabled={busy || status !== "ready" || state.demo} onClick={syncNow}>
              {busy ? "正在同步…" : "同步这个档案"}
            </Btn>
            {status === "offline" && (
              <Btn kind="secondary" disabled={busy} onClick={() => check()}>
                重新连接
              </Btn>
            )}
          </div>
          {state.demo && <Note>示例档案不参与同步。</Note>}
          {newcomers.map((r) => (
            <div className="source-row" key={r.id}>
              <strong>{r.name || "未命名档案"}</strong>
              <span>
                来自{r.device || "另一台设备"} · {new Date(r.sentAt).toLocaleString("zh-CN")}
              </span>
              <Btn kind="secondary" disabled={busy} onClick={() => take(r)}>
                加到本机
              </Btn>
            </div>
          ))}
        </>
      )}
      {error && <p role="alert">{error}</p>}
      <Help title="同步怎么工作">
        <p>
          电脑上的预览服务器保存每台设备最近发来的一份档案（在项目的 .youdu-sync
          文件夹里，只在这台电脑上），重启后仍在。合并在设备上进行：同一条记录取最近修改的一边，在一边删除的记录在另一边也移到“已删除”，可以恢复；两边各自记的饮水会相加。
        </p>
        <p>
          点“同步”时，这台设备先取回电脑上最新的一份，合并后再发回去。所以在手机上记完点一次，回到电脑上再点一次，两边就一致了。报告原件也会同步；正在进行的训练不同步。同步不是备份，仍请定期导出备份。
        </p>
      </Help>
    </Section>
  );
}
