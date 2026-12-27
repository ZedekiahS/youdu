import { backupSnapshot, validateBackup, packState, unpackState } from "./storage-core.js";
import { reportCrc32 } from "./report-files.js";
import {
  crc32,
  headerChecksum,
  readVolumeHeader,
  HEADER_LIMIT,
  SYNC_LIMIT,
  VOLUME_SIZE,
  VOLUME_TYPE,
} from "./volume-format.js";

export const MAX_BACKUP_BYTES = 120 * 1024 * 1024;
export function checkBackupSize(bytes) {
  if (bytes > MAX_BACKUP_BYTES)
    throw Error("备份文件超过 120 MiB，目前无法完整导出或导入该大小的单档案备份");
}
const jsonSize = (data) => new Blob([JSON.stringify(data)]).size;
const fileHeader = (r) => ({ id: r.id, type: r.type, name: r.name, base64: "" });
function payloadFor(state, snapshot, extra) {
  return {
    format: "youdu-backup",
    version: 2,
    exportedAt: new Date().toISOString(),
    ...extra,
    state: snapshot(state),
    files: [],
  };
}
function jsonPayload(state, snapshot, extra, added) {
  // Include a pending original before checking the snapshot's indicator links.
  const payload = payloadFor(
    added ? { ...state, reports: [...state.reports, added] } : state,
    snapshot,
    extra,
  );
  // Keep the checks outside the profile. Fixed-width values make the estimate exact.
  payload.fileCrc32 = Object.fromEntries(payload.state.reports.map((r) => [r.id, "00000000"]));
  return payload;
}
function canExport(state) {
  if (state.loadError) throw Error("本机档案读取失败，请先核对原有资料，当前无法导出");
  if (state.reportDeletions?.length) throw Error("请先在身体资料中完成原件删除，再导出备份");
}
export function backupEstimate(state, { snapshot = backupSnapshot, extra = {}, added } = {}) {
  const payload = jsonPayload(state, snapshot, extra, added);
  let bytes = jsonSize(payload),
    originals = 0,
    unknown = 0;
  for (const [i, r] of payload.state.reports.entries()) {
    if (!Number.isSafeInteger(r.size) || r.size <= 0) unknown++;
    else {
      bytes += jsonSize(fileHeader(r)) + 4 * Math.ceil(r.size / 3) + (i ? 1 : 0);
      originals += r.size;
    }
  }
  const packed = new Blob([packState(payload.state)]).size + originals;
  return { bytes, packed, unknown, volumes: Math.ceil(packed / VOLUME_SIZE) };
}
// LAN sync sends the profile as it is (profileSnapshot), without reserving other
// local members' batch portions the way a standalone backup does.
export async function buildBackupFile(
  state,
  getOriginal,
  encode,
  { snapshot = backupSnapshot, extra = {} } = {},
) {
  canExport(state);
  const payload = jsonPayload(state, snapshot, extra);
  let bytes = jsonSize(payload);
  checkBackupSize(bytes);
  for (const report of state.reports) {
    const original = await getOriginal(report.id);
    if (!original) throw Error("未找到报告原件：" + report.name + "。备份未生成，请先核对。");
    const file = fileHeader(report);
    bytes += jsonSize(file) + 4 * Math.ceil(original.size / 3) + (payload.files.length ? 1 : 0);
    checkBackupSize(bytes);
    file.base64 = await encode(original);
    payload.fileCrc32[file.id] = reportCrc32(file);
    payload.files.push(file);
  }
  validateBackup(payload);
  const blob = new Blob([JSON.stringify(payload)], { type: "application/json" });
  checkBackupSize(blob.size);
  return blob;
}

// Stream bounded pieces. In particular, never construct one base64 string for
// a large archive. Blob slices keep the original MIME types and bytes intact.
async function checksum(blob, value) {
  const chunk = 2 * 1024 * 1024;
  for (let offset = 0; offset < blob.size; offset += chunk)
    value = crc32(new Uint8Array(await blob.slice(offset, offset + chunk).arrayBuffer()), value);
  return value;
}
export async function buildVolumes(
  state,
  getOriginal,
  { setId, snapshot = backupSnapshot, extra = {}, partSize = VOLUME_SIZE, forSync = false },
) {
  canExport(state);
  const payload = payloadFor(state, snapshot, extra);
  for (const r of payload.state.reports) {
    const blob = await getOriginal(r.id);
    if (!(blob instanceof Blob)) throw Error("未找到报告原件：" + r.name);
    r.size ??= blob.size;
    r.type ??= blob.type;
    payload.files.push({ id: r.id, type: r.type, blob });
  }
  validateBackup(payload);
  const packed = new Blob([packState(payload.state)]);
  checkBackupSize(packed.size);
  const data = new Blob([packed, ...payload.files.map((f) => f.blob)]);
  if (forSync && data.size + HEADER_LIMIT > SYNC_LIMIT)
    throw Error("含原件的同步副本超过 256 MiB，请用分卷备份完整转移");
  const length = forSync ? data.size : partSize;
  const count = Math.ceil(data.size / length);
  const volumes = [];
  for (let index = 0; index < count; index++) {
    const part = data.slice(index * length, (index + 1) * length);
    const header = {
      format: "youdu-volume",
      version: 1,
      setId,
      index,
      count,
      profileId: state.profileId,
      name: state.profile.name,
      device: extra.device,
      stateSize: packed.size,
      size: part.size,
    };
    header.crc = await checksum(part, headerChecksum(header));
    const line = JSON.stringify(header) + "\n";
    if (new Blob([line]).size > HEADER_LIMIT) throw Error("分卷头过长，未生成备份");
    const volume = new Blob([line, part], { type: VOLUME_TYPE });
    if (!forSync) checkBackupSize(volume.size);
    volumes.push(volume);
  }
  return volumes;
}
export async function readVolumes(files, { forSync = false } = {}) {
  if (!files.length || (forSync && files.length !== 1)) throw Error("请选择同一次导出的全部分卷");
  const pieces = [];
  let first;
  for (const file of files) {
    if (forSync) {
      if (file.size > SYNC_LIMIT) throw Error("同步副本超过 256 MiB");
    } else checkBackupSize(file.size);
    const {
      header: h,
      offset,
      seed,
    } = readVolumeHeader(new Uint8Array(await file.slice(0, HEADER_LIMIT).arrayBuffer()));
    first ??= h;
    if (h.count !== files.length) throw Error(`备份需要 ${h.count} 卷，请一次选中全部分卷`);
    if (
      h.setId !== first.setId ||
      h.profileId !== first.profileId ||
      h.stateSize !== first.stateSize
    )
      throw Error("分卷来自不同备份，请重新选择");
    if (pieces[h.index]) throw Error("分卷重复，请检查是否缺少其他卷");
    const part = file.slice(offset);
    if (part.size !== h.size || (await checksum(part, seed)) !== h.crc)
      throw Error(`第 ${h.index + 1} 卷损坏，未导入`);
    pieces[h.index] = part;
  }
  const data = new Blob(pieces);
  checkBackupSize(first.stateSize);
  const state = unpackState(await data.slice(0, first.stateSize).text());
  if (
    state?.profileId !== first.profileId ||
    !Array.isArray(state.reports) ||
    state.reports.length > 50000
  )
    throw Error("分卷档案或报告清单无效");
  let start = first.stateSize;
  const originals = state.reports.map((r) => {
    if (!Number.isSafeInteger(r.size) || r.size <= 0 || start + r.size > data.size)
      throw Error("报告原件不完整");
    const blob = data.slice(start, start + r.size, r.type);
    start += r.size;
    return { id: r.id, type: r.type, blob };
  });
  if (start !== data.size) throw Error("备份与原件清单不一致");
  return { format: "youdu-backup", version: 2, state, files: originals };
}
export async function readBackupFiles(files) {
  if (files.length !== 1 || files[0].name?.toLowerCase().endsWith(".youdu"))
    return readVolumes(files);
  checkBackupSize(files[0].size);
  return JSON.parse(await files[0].text());
}
