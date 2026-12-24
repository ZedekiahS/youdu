// Saves the whole public food library on this device after the first online
// visit, so foods can be searched and logged offline even if the library page
// was never opened. The service worker answers /data/ from the same cache.
// __OFFLINE_FOOD_FILES__ is filled in by the build: [[path, sha256], …].
/* global __OFFLINE_FOOD_FILES__ */
import { useSyncExternalStore } from "react";

export const DATA_CACHE = "youdu-data-v1"; // same name as in src/sw/service-worker.js
const DONE = "/data/.offline-library";

const hex = (buffer) =>
  [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, "0")).join("");
export const sha256 = async (bytes) => hex(await crypto.subtle.digest("SHA-256", bytes));

// Resolves once every file is stored with the expected content; rejects when a
// file cannot be fetched or stored. Finished files are kept, so a later call
// continues where this one stopped.
export async function saveLibrary(files, cache, load, onProgress = () => {}) {
  const version = await sha256(new TextEncoder().encode(JSON.stringify(files))),
    done = await cache.match(DONE),
    stored = new Set((await cache.keys()).map((r) => new URL(r.url).pathname));
  if (done && (await done.text()) === version && files.every(([path]) => stored.has(path))) return;
  const replacements = [];
  let count = 0;
  for (const [path, hash] of files) {
    onProgress(count++, files.length);
    const old = stored.has(path) && (await cache.match(path, { ignoreVary: true }));
    if (old && (await sha256(await old.arrayBuffer())) === hash) continue;
    const response = await load(path);
    if (!response.ok) throw Error(path + " " + response.status);
    const copy = response.clone();
    if ((await sha256(await response.arrayBuffer())) !== hash) throw Error(path + " changed");
    // Swap outdated files together at the end, so an interrupted update does
    // not leave an index and name table from different versions.
    if (old) replacements.push([path, copy]);
    else await cache.put(path, copy);
  }
  for (const [path, response] of replacements) await cache.put(path, response);
  await cache.put(DONE, new Response(version));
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
        await caches.open(DATA_CACHE),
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
