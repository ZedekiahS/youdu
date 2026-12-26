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
    throw Error("连不上电脑。请确认电脑已启动有度，手机和电脑已连接同一个 Wi-Fi");
  }
  if (response.ok) return response;
  const detail = await response.json().catch(() => null);
  const error = Error(
    response.status === 404 && !detail
      ? "当前地址没有连接到电脑上的有度"
      : detail?.message || detail?.error || "电脑未能处理这次请求，请稍后重试",
  );
  error.status = response.status;
  throw error;
}
