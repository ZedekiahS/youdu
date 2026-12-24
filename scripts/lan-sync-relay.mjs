// LAN sync mailbox, served by the dev and preview servers. It keeps the latest
// copy each device sent, in memory and in .youdu-sync/ on this computer (ignored
// by git), so a restart (for example switching from http to https) keeps it.
// Devices merge locally (src/sync-merge.js).
import { randomInt } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

const MAX_BYTES = 130 * 1024 * 1024,
  MAX_FAILURES = 20,
  PREFIX = "/__youdu-sync";

export function lanSyncRelay(
  server,
  {
    log = false,
    code = process.env.YOUDU_SYNC_CODE,
    dir = process.env.YOUDU_SYNC_DIR || ".youdu-sync",
  } = {},
) {
  const secret = /^\d{6}$/.test(code || "") ? code : String(randomInt(0, 1e6)).padStart(6, "0");
  const boxes = new Map();
  if (dir)
    try {
      for (const name of readdirSync(dir).filter((n) => n.endsWith(".json"))) {
        const box = JSON.parse(readFileSync(path.join(dir, name), "utf8"));
        if (box?.id && box.space && typeof box.body === "string")
          boxes.set(box.space + ":" + box.id, box);
      }
    } catch {
      // No saved copies yet.
    }
  // Throws when the copy cannot be written, so the device is told it failed.
  const keep = (box) => {
    if (!dir) return;
    const file = path.join(dir, `${box.space}-${box.id}.json`);
    try {
      mkdirSync(dir, { recursive: true });
      writeFileSync(file + ".tmp", JSON.stringify(box));
      renameSync(file + ".tmp", file);
    } catch (e) {
      rmSync(file + ".tmp", { force: true });
      throw e;
    }
  };
  let failures = 0;
  if (log)
    server.httpServer?.once("listening", () =>
      console.log(`\n  有度局域网同步码：${secret}（只在本次运行有效，重启后更换）\n`),
    );
  const send = (response, status, body) => {
    response.writeHead(status, {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    });
    response.end(body === undefined ? "" : typeof body === "string" ? body : JSON.stringify(body));
  };
  // Shared with the AI relay, so wrong codes on either path count together.
  const authorize = (request) => {
    if (failures >= MAX_FAILURES)
      return { status: 423, error: "同步码错误次数过多，请在电脑上重启预览服务器" };
    if (request.headers["x-youdu-sync-code"] === secret) return null;
    // Asking without a code is not a guess.
    if (request.headers["x-youdu-sync-code"]) failures++;
    return { status: 401, error: "同步码不正确" };
  };
  server.middlewares.use(PREFIX, (request, response) => {
    const denied = authorize(request);
    if (denied) return send(response, denied.status, { error: denied.error });
    const url = new URL(request.url, "http://local"),
      space = url.searchParams.get("space") === "qa" ? "qa" : "main",
      parts = url.pathname.split("/").filter(Boolean);
    if (request.method === "GET" && parts[0] === "status") return send(response, 200, { ok: true });
    if (parts[0] !== "profiles") return send(response, 404, { error: "未知地址" });
    const id = parts[1] && decodeURIComponent(parts[1]);
    if (id && !/^[\w-]{1,80}$/.test(id)) return send(response, 400, { error: "档案编号无效" });
    if (request.method === "GET" && !id)
      return send(
        response,
        200,
        [...boxes.values()]
          .filter((b) => b.space === space)
          .map(({ id, name, device, sentAt, bytes }) => ({ id, name, device, sentAt, bytes })),
      );
    const key = space + ":" + id;
    const client = request.headers["x-youdu-client"];
    const upload = request.headers["x-youdu-upload"];
    const validToken = (value) => typeof value === "string" && /^[0-9a-f-]{36}$/i.test(value);
    if (
      (client !== undefined && !validToken(client)) ||
      (upload !== undefined && (!client || !validToken(upload)))
    )
      return send(response, 400, { error: "同步请求编号无效" });
    if (request.method === "GET") {
      const box = boxes.get(key);
      if (!box) return send(response, 404, { error: "电脑上还没有这个档案" });
      response.setHeader("x-youdu-version", box.version || box.sentAt);
      if (client && box.receipts?.[client])
        response.setHeader("x-youdu-receipt", box.receipts[client]);
      return send(response, 200, box.body);
    }
    if (request.method === "PUT") {
      const chunks = [];
      let bytes = 0,
        aborted = false;
      request.on("data", (chunk) => {
        bytes += chunk.length;
        if (bytes > MAX_BYTES && !aborted) {
          aborted = true;
          send(response, 413, { error: "档案超过 130 MiB，无法同步" });
          request.destroy();
        } else if (!aborted) chunks.push(chunk);
      });
      request.on("end", () => {
        if (aborted) return;
        const body = Buffer.concat(chunks).toString("utf8");
        let meta;
        try {
          meta = JSON.parse(body);
        } catch {
          return send(response, 400, { error: "内容无法读取" });
        }
        if (meta?.format !== "youdu-backup" || meta.state?.profileId !== id)
          return send(response, 400, { error: "内容与档案编号不符" });
        // Only replace the copy the device merged with; otherwise it must merge again.
        const current = boxes.get(key),
          seen = request.headers["x-youdu-base"];
        if (seen !== undefined && seen !== (current ? current.version || current.sentAt : "none"))
          return send(response, 409, { error: "电脑上的副本刚被另一台设备更新，请再同步一次" });
        const box = {
          version: String(Date.now()) + "-" + randomInt(0, 1e9),
          receipts: { ...current?.receipts, ...(upload ? { [client]: upload } : {}) },
          id,
          space,
          body,
          bytes,
          name: String(meta.state.profile?.name || "").slice(0, 80),
          device: String(meta.device || "").slice(0, 40),
          sentAt: new Date().toISOString(),
        };
        try {
          keep(box);
        } catch (e) {
          return send(response, 507, {
            error: "电脑未能保存同步副本（" + e.code + "），本次没有发送成功，请检查磁盘后重试",
          });
        }
        boxes.set(key, box);
        send(response, 200, { ok: true });
      });
      return;
    }
    send(response, 405, { error: "不支持的操作" });
  });
  return authorize;
}
