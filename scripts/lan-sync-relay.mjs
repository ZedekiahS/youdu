// LAN sync mailbox, served by the dev and preview servers. It keeps the latest
// copy each device sent, in memory and in .youdu-sync/ on this computer (ignored
// by git), so a restart (for example switching from http to https) keeps it.
// Devices merge locally (src/sync-merge.js).
import { randomInt } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { VOLUME_TYPE, SYNC_LIMIT, readVolumeHeader, crc32 } from "../src/volume-format.js";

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
        if (
          /^[\w-]{1,80}$/.test(box?.id || "") &&
          ["qa", "main"].includes(box.space) &&
          (typeof box.body === "string" || (box.binary && /^\d+-\d+$/.test(box.version)))
        )
          boxes.set(box.space + ":" + box.id, box);
      }
    } catch {
      // No saved copies yet.
    }
  // Throws when the copy cannot be written, so the device is told it failed.
  const binaryPath = (box) => path.join(dir, `${box.space}-${box.id}.${box.version}.bin`);
  const keep = (box, current) => {
    if (!dir) return;
    const file = path.join(dir, `${box.space}-${box.id}.json`);
    try {
      mkdirSync(dir, { recursive: true });
      // Publish the pointer only after every original has reached disk. A
      // failed upload must leave the previous version and receipts usable.
      if (box.binary) writeFileSync(binaryPath(box), box.body, { flag: "wx" });
      writeFileSync(file + ".tmp", JSON.stringify(box.binary ? { ...box, body: undefined } : box));
      renameSync(file + ".tmp", file);
      if (box.binary) delete box.body;
    } catch (e) {
      rmSync(file + ".tmp", { force: true });
      if (box.binary && e.code !== "EEXIST") rmSync(binaryPath(box), { force: true });
      throw e;
    }
    if (current?.binary) {
      try {
        rmSync(binaryPath(current), { force: true });
      } catch (e) {
        console.warn("旧同步副本未能清理", e.code);
      }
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
      return { status: 423, error: "同步码错误次数过多，请重启电脑上的有度后再试" };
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
      if (box.binary) {
        if (request.headers["x-youdu-volume"] !== "1")
          return send(response, 426, { error: "含大文件的档案需要两端都使用新版有度" });
        let bytes;
        try {
          bytes = dir ? readFileSync(binaryPath(box)) : box.body;
          if (bytes.length !== box.bytes) throw Error("incomplete");
        } catch {
          return send(response, 503, { error: "电脑上的报告副本缺失或不完整，未覆盖本机资料" });
        }
        response.writeHead(200, {
          "cache-control": "no-store",
          "content-type": VOLUME_TYPE,
          "content-length": bytes.length,
        });
        return response.end(bytes);
      }
      return send(response, 200, box.body);
    }
    if (request.method === "PUT") {
      const binary = request.headers["content-type"] === VOLUME_TYPE;
      const limit = binary ? SYNC_LIMIT : MAX_BYTES;
      const chunks = [];
      let bytes = 0,
        aborted = false;
      request.on("data", (chunk) => {
        bytes += chunk.length;
        if (bytes > limit && !aborted) {
          aborted = true;
          send(response, 413, {
            error: `档案超过 ${limit / 1024 / 1024} MiB，无法同步，请导出完整备份`,
          });
          request.destroy();
        } else if (!aborted) chunks.push(chunk);
      });
      request.on("end", () => {
        if (aborted) return;
        const body = binary ? Buffer.concat(chunks) : Buffer.concat(chunks).toString("utf8");
        chunks.length = 0;
        let meta;
        try {
          if (binary) {
            const { header: h, offset, seed } = readVolumeHeader(body);
            if (
              h.count !== 1 ||
              h.size !== bytes - offset ||
              h.stateSize > h.size ||
              crc32(body.subarray(offset), seed) !== h.crc
            )
              throw Error("incomplete");
            meta = {
              format: "youdu-backup",
              state: { profileId: h.profileId, profile: { name: h.name } },
              device: h.device,
            };
          } else meta = JSON.parse(body);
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
          binary,
          body,
          bytes,
          name: String(meta.state.profile?.name || "").slice(0, 80),
          device: String(meta.device || "").slice(0, 40),
          sentAt: new Date().toISOString(),
        };
        try {
          keep(box, current);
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
