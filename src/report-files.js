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
  const raw = atob(file.base64),
    bytes = new Uint8Array(raw.length);
  for (let i = 0; i < bytes.length; i++) bytes[i] = raw.charCodeAt(i);
  return { id: file.id, blob: new Blob([bytes], { type: file.type }) };
}
