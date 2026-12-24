// Requests to the services on the computer's preview server (LAN sync and AI).
// Both check the same 6-digit code, kept on this device only.
import { SANDBOX } from "./model";

const CODE_KEY = "youdu-sync-code";
export const readCode = () => {
  try {
    return localStorage.getItem(CODE_KEY) || "";
  } catch {
    return "";
  }
};
export function saveCode(value) {
  try {
    localStorage.setItem(CODE_KEY, value);
  } catch {
    // Keep it for this page only.
  }
}
export async function callComputer(path, code, options = {}) {
  let response;
  try {
    response = await fetch(path + (SANDBOX ? "?space=qa" : ""), {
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
      ? "这个地址没有连接电脑的服务。请用电脑上 npm run preview:lan 提供的地址打开"
      : detail?.error || "请求失败（" + response.status + "）",
  );
  error.status = response.status;
  throw error;
}
