// Saves the whole public food library on this device after the first online
// visit, so foods can be searched and logged offline even if the library page
// was never opened. Each library version has its own cache; the service worker
// answers /data/ from the one that is complete (marked with DONE).
// __OFFLINE_FOOD_FILES__ is filled in by the build: [[path, sha256], …].
/* global __OFFLINE_FOOD_FILES__ */
import { useSyncExternalStore } from "react";

// The same names are used in src/sw/service-worker.js.
const PREFIX = "youdu-library-",
  DONE = "/data/.complete",
  USED_FILES = "youdu-data-v1"; // files cached when first used

const hex = (buffer) =>
  [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, "0")).join("");
export const sha256 = async (bytes) => hex(await crypto.subtle.digest("SHA-256", bytes));
const pathOf = (request) => new URL(request.url).pathname;

// Resolves once every file is stored with the expected content; rejects when a
// file cannot be fetched or stored. Finished files are kept, so a later call
// continues where this one stopped, and the previous complete version stays in
// use until the new one is complete.
export async function saveLibrary(files, storage, load, onProgress = () => {}) {
  const version = await sha256(new TextEncoder().encode(JSON.stringify(files))),
    name = PREFIX + version,
    previous = [];
  for (const other of await storage.keys()) {
    if (!other.startsWith(PREFIX) || other === name) continue;
    const cache = await storage.open(other);
    if (await cache.match(DONE)) previous.push([other, cache]);
    else await storage.delete(other);
  }
  const target = await storage.open(name),
    stored = new Set((await target.keys()).map(pathOf));
  let count = 0;
  for (const [path, hash] of files) {
    onProgress(count++, files.length);
    if (stored.has(path)) continue;
    const verified = async (response) =>
      response && (await sha256(await response.clone().arrayBuffer())) === hash ? response : null;
    let response = null;
    for (const [, cache] of previous) response ||= await verified(await cache.match(path));
    if (!response) {
      const fresh = await load(path);
      if (!fresh.ok) throw Error(path + " " + fresh.status);
      response = await verified(fresh);
      if (!response) throw Error(path + " changed");
    }
    await target.put(path, response);
  }
  if (!stored.has(DONE)) await target.put(DONE, new Response(version));
  for (const [other] of previous) await storage.delete(other);
  // The complete library replaces the copies kept from earlier use.
  const used = await storage.open(USED_FILES);
  for (const request of await used.keys())
    if (pathOf(request).startsWith("/data/")) await used.delete(request);
}

// null (not started) | { state: "saving", percent } | { state: "ready" | "waiting" | "full" }
let status = null,
  running = false;
const listeners = new Set();
function report(next) {
  status = next;
  listeners.forEach((f) => f());
}
async function run() {
  if (running || status?.state === "ready") return;
  running = true;
  try {
    // One tab downloads at a time; the next one then finds the files in place.
    await navigator.locks.request("youdu-offline-library", async () =>
      saveLibrary(
        __OFFLINE_FOOD_FILES__,
        caches,
        // "reload" also tells the service worker not to answer from its cache.
        (path) => fetch(path, { cache: "reload" }),
        (n, total) => report({ state: "saving", percent: Math.floor((n / total) * 100) }),
      ),
    );
    report({ state: "ready" });
  } catch (e) {
    report({ state: e?.name === "QuotaExceededError" ? "full" : "waiting" });
  } finally {
    running = false;
  }
}
export function keepLibraryOffline() {
  run();
  // Continue an unfinished download when the computer may be reachable again.
  window.addEventListener("online", run);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") run();
  });
}

export function OfflineLibraryStatus() {
  const s = useSyncExternalStore(
    (f) => {
      listeners.add(f);
      return () => listeners.delete(f);
    },
    () => status,
  );
  if (!s) return null;
  return {
    saving: `公共食品库：正在存到本机（${s.percent}%）`,
    ready: "公共食品库：已存到本机，断网也能查",
    waiting: "公共食品库：还没存完，连上电脑后打开应用会自动继续",
    full: "公共食品库：本机空间不足，没有存完。腾出空间后重新打开应用会继续",
  }[s.state];
}
