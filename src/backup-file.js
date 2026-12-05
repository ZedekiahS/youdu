import { backupSnapshot, validateBackup } from "./storage-core.js";

export const MAX_BACKUP_BYTES = 120 * 1024 * 1024;
export function checkBackupSize(bytes) {
  if (bytes > MAX_BACKUP_BYTES)
    throw Error("备份文件超过 120 MiB，目前无法完整导出或导入该大小的单档案备份");
}
// LAN sync sends the profile as it is (profileSnapshot), without reserving other
// local members' batch portions the way a standalone backup does.
export async function buildBackupFile(
  state,
  getOriginal,
  encode,
  { snapshot = backupSnapshot, extra = {} } = {},
) {
  if (state.loadError) throw Error("本机档案读取失败，请先核对原有资料，当前无法导出");
  if (state.reportDeletions?.length) throw Error("请先在身体资料中完成原件删除，再导出备份");
  const payload = {
    format: "youdu-backup",
    version: 2,
    exportedAt: new Date().toISOString(),
    ...extra,
    state: snapshot(state),
    files: [],
  };
  let bytes = new Blob([JSON.stringify(payload)]).size;
  checkBackupSize(bytes);
  for (const report of state.reports) {
    const original = await getOriginal(report.id);
    if (!original) throw Error("未找到报告原件：" + report.name + "。备份未生成，请先核对。");
    const file = { id: report.id, type: report.type, name: report.name, base64: "" };
    bytes +=
      new Blob([JSON.stringify(file)]).size +
      4 * Math.ceil(original.size / 3) +
      (payload.files.length ? 1 : 0);
    checkBackupSize(bytes);
    file.base64 = await encode(original);
    payload.files.push(file);
  }
  validateBackup(payload);
  const blob = new Blob([JSON.stringify(payload)], { type: "application/json" });
  checkBackupSize(blob.size);
  return blob;
}
