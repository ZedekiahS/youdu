import React, { useEffect, useState } from "react";
import {
  buildBackupFile,
  buildVolumes,
  backupEstimate,
  MAX_BACKUP_BYTES,
  readVolumes,
} from "./backup-file.js";
import { VOLUME_TYPE } from "./volume-format.js";
import { writeReportFiles } from "./report-write.js";
import { readBase64, decodeOriginal } from "./report-files.js";
import {
  acknowledgeUpload,
  mergeProfiles,
  markSynced,
  waterCorrectionStamps,
} from "./sync-merge.js";
import { allocatedServings, gramsForServings } from "./workflows.js";
import { snapshotReservations, PORTION_TOLERANCE } from "./batch-portions.js";
import { finishReportDeletion } from "./report-management.js";
import { profileSnapshot, validateBackup } from "./storage-core.js";
import { profileWriter, recipeById, reportStore, STORE_KEY, uid } from "./model";
import { reconcileShoppingChecks } from "./preparation-state.js";
import { callComputer, readCode, saveCode } from "./lan-client";
import { Btn, Section, Help, Note } from "./ui";
import { RecordReview } from "./RecordRecovery";
import { withReports } from "./report-conflicts.js";

const BASE = "/__youdu-sync/";
const deviceName = () =>
  /iPhone|iPad/.test(navigator.userAgent)
    ? "iPhone/iPad"
    : /Android/.test(navigator.userAgent)
      ? "Android"
      : "电脑";
const call = (path, code, options) => callComputer(BASE + path, code, options);
const readCopy = async (response) =>
  validateBackup(
    response.headers.get("content-type")?.split(";")[0] === VOLUME_TYPE
      ? await readVolumes([await response.blob()], { forSync: true })
      : await response.json(),
  );
const newReports = (local, merged) =>
  merged.reports.filter((r) => !local.reports.some((x) => x.id === r.id));

export function LanSync({ state, setState, getState, notify, update }) {
  const [code, setCode] = useState(readCode),
    [status, setStatus] = useState("checking"),
    [busy, setBusy] = useState(false),
    [review, setReview] = useState(null),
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
  function submitCode(e) {
    e.preventDefault();
    const value = new FormData(e.currentTarget).get("code").trim();
    saveCode(value);
    setCode(value);
    check(value);
  }
  // Sends profile `owner` as it is now, on top of the computer's copy
  // `version` (the one this device just took in). If another device stored a
  // newer copy meanwhile, the computer answers 409 and nothing is replaced.
  // Shared batches carry only meal identifiers, portion counts and change times.
  async function upload(owner, version, client, held) {
    const latest = getState(),
      current = latest.profileId === owner ? latest : latest.otherProfiles?.[owner];
    if (!current) throw Error("这个档案已不在本机，未发送");
    const p = held ? withReports(current, held.state) : current;
    const profiles = [latest, ...Object.values(latest.otherProfiles || {})];
    const snapshot = (profile) => {
      const copy = profileSnapshot(profile);
      delete copy.activeWorkout;
      delete copy.recipeEdits;
      delete copy.syncEdits;
      delete copy.syncPendingUploads;
      delete copy.syncReceivedAt;
      delete copy.reportsDeferred;
      for (const b of copy.batches) snapshotReservations(b, profiles, owner);
      return copy;
    };
    const options = { snapshot, extra: { device: deviceName() } };
    const original = (id) =>
      held ? decodeOriginal(held.files.find((f) => f.id === id)).blob : reportStore("get", id);
    const { bytes, unknown } = backupEstimate(p, options);
    const blob =
      bytes > MAX_BACKUP_BYTES || unknown
        ? (await buildVolumes(p, original, { ...options, setId: uid(), forSync: true }))[0]
        : await buildBackupFile(p, original, readBase64, options);
    const water = { ...p.water },
      edits = Object.fromEntries(
        Object.entries(p.syncEdits || {})
          .filter(([k]) => !held || !k.startsWith("indicators:"))
          .map(([k, v]) => [k, v.at]),
      ),
      corrections = waterCorrectionStamps(p);
    // A request from this same base version could still be in flight. Retain
    // its water snapshot until the relay advances beyond that version.
    const pending = (p.syncPendingUploads || []).filter((item) => item.version === version);
    let attempt = pending.find(
      (item) =>
        JSON.stringify(item.water) === JSON.stringify(water) &&
        JSON.stringify(item.edits || {}) === JSON.stringify(edits) &&
        JSON.stringify(item.corrections) === JSON.stringify(corrections),
    );
    if (!attempt) {
      attempt = { id: uid(), version, water, corrections, edits };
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
        "content-type": blob.type,
        "x-youdu-base": version,
        "x-youdu-client": client,
        "x-youdu-upload": attempt.id,
      },
      body: blob,
    });
    return attempt.id;
  }
  async function run(task, choices) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const message = await profileWriter.withFiles(task);
      setReview(null);
      notify(message);
      await check();
    } catch (e) {
      const groups = e.workoutConflicts || e.recordConflicts;
      if (groups) setReview({ owner: state.profileId, groups, choices });
      else {
        setReview(null);
        setError(e.message);
      }
    } finally {
      setBusy(false);
    }
  }
  // Pull this profile from the computer, merge, save, then send the merged copy
  // back. When another device stored its copy in between, start over from that
  // copy (the local merge is already saved, so nothing is counted twice).
  const syncNow = (choices) =>
    run(async () => {
      const owner = getState().profileId;
      for (let attempt = 0; ; attempt++) {
        try {
          return await syncOnce(owner, choices);
        } catch (e) {
          if (e.status !== 409 || attempt >= 3) throw e;
        }
      }
    }, choices);
  async function syncOnce(owner, choices) {
    const latest = getState(),
      base = latest.profileId === owner ? latest : null;
    if (!base) throw Error("同步期间切换了档案；已同步的部分已保存，请切回该档案再同步一次");
    if (base.loadError) throw Error("本机档案读取失败，暂不能同步");
    if (base.reportDeletions?.length) throw Error("请先在身体资料中完成原件删除，再同步");
    let data = null,
      held = null,
      receipt = null,
      version = "none";
    const clientKey = STORE_KEY + "-sync-client";
    const client = localStorage.getItem(clientKey) || uid();
    localStorage.setItem(clientKey, client);
    try {
      const response = await call("profiles/" + encodeURIComponent(owner), code, {
        headers: { "x-youdu-client": client, "x-youdu-volume": "1" },
      });
      version = response.headers.get("x-youdu-version") || "none";
      receipt = response.headers.get("x-youdu-receipt");
      data = await readCopy(response);
    } catch (e) {
      if (e.status !== 404) throw e;
    }
    let summary = "电脑上还没有这个档案，已发送本机记录";
    if (data) {
      const local = profileSnapshot(base);
      acknowledgeUpload(local, receipt);
      const {
        state: merged,
        counts,
        holdReports,
      } = mergeProfiles(
        local,
        data.state,
        undefined,
        Object.values(base.otherProfiles || {}),
        choices,
        { reviewWeights: true, reviewWater: true },
      );
      reconcileShoppingChecks(merged, recipeById);
      if (holdReports) held = data;
      // Shared batches: all profiles on this device plus other devices' family
      // portions must still fit in what was cooked.
      const together = { ...merged, otherProfiles: base.otherProfiles };
      for (const b of merged.batches) {
        const total = allocatedServings(together, b) + (b.reservedPortions || 0);
        if (total > (b.reviewTotal || b.servings) + PORTION_TOLERANCE) {
          const excess = b.cookedGrams
            ? `${gramsForServings(b, total)} 克，超过熟重 ${b.cookedGrams} 克`
            : `${Number(total.toFixed(2))} 份，超过做好的 ${b.servings} 份`;
          throw Error(
            `“${b.title || "这次制作"}”在两台设备上一共记了 ${excess}。请先在其中一台更正或删除多记的份量，再同步，两边资料都没有改动`,
          );
        }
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
          : "已合并，电脑已收到本机记录") + (warning ? "；" + warning : "");
    }
    // Only a confirmed upload moves the starting point for the next merge.
    const sent = await upload(owner, version, client, held);
    if (
      !update((s) => {
        const p = s.profileId === owner ? s : s.otherProfiles?.[owner];
        if (p) {
          acknowledgeUpload(p, sent);
          if (held) p.reportsDeferred = true;
          else delete p.reportsDeferred;
        }
      })
    )
      throw Error("电脑已收到副本，本机尚未确认，请再同步一次");
    return held ? "其他记录已同步，报告与指标暂未同步" : summary;
  }
  const take = (entry) =>
    run(async () => {
      const data = await readCopy(
        await call("profiles/" + encodeURIComponent(entry.id), code, {
          headers: { "x-youdu-volume": "1" },
        }),
      );
      if (data.state.profileId !== entry.id) throw Error("档案编号不符，未导入");
      const known = getState();
      if (known.profileId === entry.id || known.otherProfiles?.[entry.id])
        throw Error("本机已有这个档案，请切换到它再同步");
      const added = markSynced(data.state);
      // Older previews also sent their paused timer. Never start it here.
      delete added.activeWorkout;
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
        <p className="muted">请在电脑上启动有度，再通过电脑显示的地址打开。</p>
      ) : status === "code" || !code ? (
        <form className="form" onSubmit={submitCode}>
          <label>
            同步码（电脑上显示的 6 位数字）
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
              ? `上次同步成功：${new Date(state.lastSyncAt).toLocaleString("zh-CN")}`
              : "这个档案还没有同步过。"}
            {mine && ` · 副本来自${mine.device || "另一台设备"}`}
          </p>
          {state.reportsDeferred && (
            <Note tone="warning">
              上次只同步了其他记录。报告和指标仍各自保留，请再次同步并核对。
            </Note>
          )}
          {(state.syncReceivedAt || state.syncPendingUploads?.length > 0) && (
            <Note tone="warning">
              {state.syncReceivedAt ? "已接收电脑副本，" : ""}本机记录待上传确认
              {busy ? "…" : "，请再同步一次。"}
            </Note>
          )}
          {review?.owner === state.profileId && (
            <RecordReview
              groups={review.groups}
              state={state}
              busy={busy}
              onConfirm={(answers) => syncNow(new Map([...(review.choices || []), ...answers]))}
              onCancel={() => {
                setReview(null);
                setError("");
              }}
            />
          )}
          <div className="workflow-actions">
            {review?.owner !== state.profileId && (
              <Btn disabled={busy || status !== "ready" || state.demo} onClick={() => syncNow()}>
                {busy ? "正在同步…" : "同步这个档案"}
              </Btn>
            )}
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
          在手机上记完后，先在手机上点“同步这个档案”，再到电脑上点一次。电脑会保留每个档案的最新副本，重启后仍在。
        </p>
        <p>
          两边新增的饮水会相加。遇到重复训练、同日不同体重或两边都修改过的饮食、配方等，会请你核对后再合并。其他更改按修改时间合并。移到“已删除”的记录仍可恢复。
        </p>
        <p>报告原件也会同步，正在进行的训练不会同步。请另外定期导出备份。</p>
      </Help>
    </Section>
  );
}
