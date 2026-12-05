#!/usr/bin/env node
// Creates a locally trusted https certificate for the LAN preview with mkcert.
// Run again when the computer's LAN address changes.
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync } from "node:fs";
import { networkInterfaces, hostname } from "node:os";
import path from "node:path";

const run = (args, options = {}) =>
  execFileSync("mkcert", args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
    ...options,
  });
try {
  run(["-help"], { stdio: "ignore" });
} catch {
  console.error(
    "没有找到 mkcert。Windows 可在 PowerShell 运行：winget install FiloSottile.mkcert\n" +
      "安装后重新打开 PowerShell，再运行 npm run cert:lan。",
  );
  process.exit(1);
}
const addresses = Object.values(networkInterfaces())
  .flat()
  .filter((a) => a && a.family === "IPv4" && !a.internal)
  .map((a) => a.address);
if (!addresses.length) console.warn("没有找到局域网 IPv4 地址，证书只包含本机地址。");
mkdirSync("certs", { recursive: true });
// Adds the local root certificate to this computer's trust store (asks once).
execFileSync("mkcert", ["-install"], { stdio: "inherit" });
execFileSync(
  "mkcert",
  [
    "-cert-file",
    "certs/lan.pem",
    "-key-file",
    "certs/lan-key.pem",
    "localhost",
    "127.0.0.1",
    "::1",
    hostname(),
    ...addresses,
  ],
  { stdio: "inherit" },
);
// Only the public root certificate is copied; mkcert's root key never leaves its folder.
copyFileSync(path.join(run(["-CAROOT"]).trim(), "rootCA.pem"), "certs/youdu-local-ca.crt");
console.log(`
证书已写入 certs/（已在 .gitignore 中）。接下来：
  npm run build
  npm run preview:lan
手机第一次使用前，先信任本机根证书（只需一次）：
  1. 手机浏览器打开 http 不行时，先用电脑把 certs/youdu-local-ca.crt 发到手机，
     或在手机打开 https://${addresses[0] || "电脑IP"}:5178/youdu-local-ca.crt（会有一次安全警告）。
  2. iPhone：安装描述文件 → 设置 › 通用 › 关于本机 › 证书信任设置 › 打开对它的完全信任。
     Android：设置 › 安全 › 加密与凭据 › 安装证书 › CA 证书。
  3. 之后打开 ${addresses.map((a) => `https://${a}:5178/`).join("  ") || "https://电脑IP:5178/"}
`);
