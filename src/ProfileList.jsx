import React, { useState } from "react";
import { UserCircle } from "@phosphor-icons/react";
import { STORE_KEY, profileWriter, reportStore, uid } from "./model";
import { dropReportFiles } from "./report-write.js";
import { removeProfile, switchProfile } from "./storage-core.js";
import { Btn, Note, Section } from "./ui";

export function ProfileList({ state, setState, getState, update, go, notify, backup, busy }) {
  const [chosen, setChosen] = useState(null),
    [error, setError] = useState(""),
    [deleting, setDeleting] = useState(false);
  const others = Object.entries(state.otherProfiles || {}),
    target = state.otherProfiles?.[chosen];
  async function remove() {
    setDeleting(true);
    setError("");
    try {
      const warning = await profileWriter.withFiles(() =>
        dropReportFiles({
          ids: [...target.reports, ...(target.reportDeletions || [])].map((r) => r.id),
          operationId: uid(),
          storage: localStorage,
          key: STORE_KEY,
          store: reportStore,
          getState,
          persist: () => update((s) => removeProfile(s, chosen)),
        }),
      );
      setChosen(null);
      notify(warning || `已从本机删除“${target.profile.name}”`);
    } catch (e) {
      setError(e.message);
    } finally {
      setDeleting(false);
    }
  }
  return (
    <Section title="本机档案" sub="共用此浏览器的人可以切换档案">
      <div className="profile-row">
        <span className="current-profile">
          <UserCircle size={22} weight="duotone" />
          当前 · {state.profile.name}
        </span>
      </div>
      {others.map(([id, p]) => (
        <div className="profile-row" key={id}>
          <strong>{p.profile.name}</strong>
          <Btn
            kind="secondary"
            aria-label={"切换到" + p.profile.name}
            onClick={() => {
              if (setState(switchProfile(state, id))) go("today");
            }}
          >
            切换
          </Btn>
          <button
            className="text-link"
            aria-label={"删除档案" + p.profile.name}
            onClick={() => {
              setChosen(id);
              setError("");
            }}
          >
            删除
          </button>
        </div>
      ))}
      {others.length > 0 && <p className="muted">要删除当前档案，请先切换到另一个。</p>}
      {target && (
        <div role="group" aria-label="确认删除档案">
          <Note tone="warning">
            从这台设备永久删除“{target.profile.name}”：{target.meals.length} 条饮食、
            {target.workouts.length} 条活动、{target.weights.length} 条体重、
            {target.reports.length}
            {
              " 份报告原件，以及其他全部记录。删除后无法撤销，建议先导出备份。已导出的备份和同步到电脑上的副本不会删除。"
            }
          </Note>
          <div className="workflow-actions">
            <Btn disabled={busy || deleting} onClick={() => backup(chosen)}>
              先导出它的备份
            </Btn>
            <Btn kind="secondary" disabled={busy || deleting} onClick={remove}>
              {deleting ? "正在删除…" : "确认永久删除"}
            </Btn>
            <Btn kind="secondary" disabled={deleting} onClick={() => setChosen(null)}>
              取消
            </Btn>
          </div>
          {error && <p role="alert">{error}</p>}
        </div>
      )}
    </Section>
  );
}
