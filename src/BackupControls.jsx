import React, { useMemo, useState } from "react";
import { backupEstimate, MAX_BACKUP_BYTES } from "./backup-file.js";
import { SYNC_LIMIT, HEADER_LIMIT } from "./volume-format.js";
import { Btn, Note, fmt } from "./ui";
const size = (n) => {
  const mib = n / (1024 * 1024);
  if (n > MAX_BACKUP_BYTES && mib < 120.005) return "略超 120 MiB";
  return n && mib < 0.005 ? "不足 0.01 MiB" : fmt(mib, 2) + " MiB";
};
export function BackupCapacity({ state, added }) {
  const estimate = useMemo(() => backupEstimate(state, { added }), [state, added]);
  const { bytes, packed, unknown, volumes } = estimate;
  return (
    <div className="backup-capacity">
      <p>
        {added ? "加入后" : "当前"}单文件备份预计 {unknown ? "至少 " : ""}
        {size(bytes)}
        {bytes <= MAX_BACKUP_BYTES && !unknown && "，可用 " + size(MAX_BACKUP_BYTES - bytes)}。
      </p>
      <progress
        value={Math.min(bytes, MAX_BACKUP_BYTES)}
        max={MAX_BACKUP_BYTES}
        aria-label="预计单文件备份大小"
      />
      {unknown ? (
        <Note>有 {unknown} 份旧原件未标大小，导出时将读取原件生成分卷。</Note>
      ) : bytes > MAX_BACKUP_BYTES ? (
        <Note>已超过 120 MiB，完整导出会生成 {volumes} 个分卷，请全部保存。</Note>
      ) : (
        bytes > MAX_BACKUP_BYTES * 0.85 && <Note>接近单文件上限，超过后会自动分卷。</Note>
      )}
      {packed + HEADER_LIMIT > SYNC_LIMIT ? (
        <Note tone="warning">原件和档案已超过局域网单次同步上限 256 MiB，请用分卷备份转移。</Note>
      ) : (
        bytes > MAX_BACKUP_BYTES && (
          <p>局域网同步将直接传输原件，预计 {size(packed)}，请两端都使用新版。</p>
        )
      )}
    </div>
  );
}
export function downloadFile(blob, name) {
  const url = URL.createObjectURL(blob),
    a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
export function VolumeDownloads({ modal, close }) {
  const [requested, setRequested] = useState([]);
  return (
    <>
      <p>
        “{modal.name}”含报告原件，共 {modal.parts.length}{" "}
        卷。请逐卷下载，恢复时一次选中同组全部文件。
      </p>
      <div className="form">
        {modal.parts.map((part, i) => (
          <Btn
            kind="secondary"
            key={i}
            onClick={() => {
              downloadFile(
                part,
                modal.prefix + "-" + (i + 1) + "-of-" + modal.parts.length + ".youdu",
              );
              if (!requested.includes(i)) setRequested([...requested, i]);
            }}
          >
            {requested.includes(i) ? "重新下载" : "下载"}第 {i + 1} 卷 · {size(part.size)}
          </Btn>
        ))}
        <Btn
          disabled={requested.length !== modal.parts.length}
          onClick={() => {
            if (modal.confirm()) close();
          }}
        >
          已核对并保存全部分卷
        </Btn>
      </div>
    </>
  );
}
