import { crc32 } from "./volume-format.js";

// The JSON format stores the original as base64. Check those exact bytes in
// bounded pieces, including on HTTP origins without Web Crypto.
export function reportCrc32({ type, base64 }) {
  const encoder = new TextEncoder(),
    chunk = 256 * 1024;
  let crc = crc32(encoder.encode(type));
  for (let i = 0; i < base64.length; i += chunk)
    crc = crc32(encoder.encode(base64.slice(i, i + chunk)), crc);
  return crc.toString(16).padStart(8, "0");
}

// Report originals as base64, for backup files and LAN sync.
export const readBase64 = (blob) =>
  new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result.split(",")[1]);
    r.onerror = () => reject(r.error || Error("无法读取报告原件"));
    r.readAsDataURL(blob);
  });
export function decodeOriginal(file) {
  if (file.blob instanceof Blob) return { id: file.id, blob: file.blob };
  const raw = atob(file.base64);
  // Older JSON exports have no checksum. At the point of materializing the
  // original, reject an unrecognizable header before writing any new records.
  const matches = {
    "image/png": raw.startsWith("\x89PNG\r\n\x1a\n"),
    "image/jpeg": raw.startsWith("\xff\xd8\xff"),
    "image/webp": raw.startsWith("RIFF") && raw.startsWith("WEBP", 8),
    "application/pdf": raw.slice(0, 1024).includes("%PDF-"),
  };
  if (!matches[file.type]) throw Error("报告原件损坏或格式不符：" + (file.name || file.id));
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < bytes.length; i++) bytes[i] = raw.charCodeAt(i);
  return { id: file.id, blob: new Blob([bytes], { type: file.type }) };
}
