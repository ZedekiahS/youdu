// Each volume starts with one UTF-8 JSON line followed by an exact slice of
// the packed profile and its originals. Shared with the local preview relay.
export const VOLUME_TYPE = "application/x-youdu-volume";
export const HEADER_LIMIT = 4096;
export const SYNC_LIMIT = 256 * 1024 * 1024;
export const VOLUME_SIZE = 48 * 1024 * 1024;

// CRC-32 detects accidental changes during transfer, not authenticity.
const table = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let i = 0; i < 8; i++) n = (n >>> 1) ^ (n & 1 ? 0xedb88320 : 0);
  return n;
});
export function crc32(bytes, previous = 0) {
  let crc = previous ^ -1;
  for (let i = 0; i < bytes.length; i++) crc = (crc >>> 8) ^ table[(crc ^ bytes[i]) & 255];
  return (crc ^ -1) >>> 0;
}
// Include the position and manifest in the checksum. Two equally sized
// slices must not be silently swapped if their indices were changed.
export const headerChecksum = (header) =>
  crc32(new TextEncoder().encode(JSON.stringify({ ...header, crc: undefined })));
export function readVolumeHeader(bytes) {
  const end = bytes.subarray(0, HEADER_LIMIT).indexOf(10);
  if (end < 0) throw Error("无法读取备份分卷头");
  let h;
  try {
    h = JSON.parse(new TextDecoder().decode(bytes.subarray(0, end)));
  } catch {
    throw Error("备份分卷头损坏，未导入");
  }
  if (
    h?.format !== "youdu-volume" ||
    h.version !== 1 ||
    typeof h.setId !== "string" ||
    !h.setId ||
    typeof h.profileId !== "string" ||
    !h.profileId ||
    !Number.isSafeInteger(h.count) ||
    h.count < 1 ||
    h.count > 50000 ||
    !Number.isSafeInteger(h.index) ||
    h.index < 0 ||
    h.index >= h.count ||
    !Number.isSafeInteger(h.stateSize) ||
    h.stateSize <= 0 ||
    !Number.isSafeInteger(h.size) ||
    h.size <= 0 ||
    !Number.isInteger(h.crc)
  )
    throw Error("备份分卷信息无效");
  return { header: h, offset: end + 1, seed: headerChecksum(h) };
}
