import test from "node:test";
import assert from "node:assert/strict";
import { saveLibrary, sha256 } from "../src/offline-library.js";

// Stands in for the browser's `caches`. Writing `full` fails like a full disk.
function memoryStorage() {
  const all = new Map(),
    storage = { full: null };
  const key = (request) => (request.url ? new URL(request.url).pathname : request);
  storage.keys = async () => [...all.keys()];
  storage.delete = async (name) => all.delete(name);
  storage.open = async (name) => {
    if (!all.has(name)) all.set(name, new Map());
    const data = all.get(name);
    return {
      match: async (path) => (data.has(path) ? new Response(data.get(path)) : undefined),
      keys: async () => [...data.keys()].map((path) => ({ url: "https://youdu.test" + path })),
      delete: async (request) => data.delete(key(request)),
      put: async (path, response) => {
        if (path === storage.full) throw new DOMException("full", "QuotaExceededError");
        data.set(path, await response.text());
      },
    };
  };
  // What the service worker would use: the complete library's files.
  storage.complete = () =>
    [...all.entries()]
      .filter(([name, data]) => name.startsWith("youdu-library-") && data.has("/data/.complete"))
      .map(([, data]) => [...data].filter(([path]) => path !== "/data/.complete").map((x) => x[1]));
  return storage;
}
const listing = (server) =>
  Promise.all(
    Object.entries(server).map(async ([path, text]) => [
      path,
      await sha256(new TextEncoder().encode(text)),
    ]),
  );
function loader(server, failAt) {
  const asked = [];
  return {
    asked,
    load: async (path) => {
      asked.push(path);
      if (path === failAt) throw TypeError("offline");
      return new Response(server[path]);
    },
  };
}

test("an interrupted library download continues, then is not repeated", async () => {
  const server = { "/data/a.json": "a1", "/data/b.json": "b1", "/data/c.json": "c1" },
    files = await listing(server),
    storage = memoryStorage(),
    used = await storage.open("youdu-data-v1");
  await used.put("/data/a.json", new Response("a0"));
  await used.put("/images/x.webp", new Response("x"));
  await assert.rejects(saveLibrary(files, storage, loader(server, "/data/b.json").load));
  assert.deepEqual(storage.complete(), []);
  const second = loader(server);
  await saveLibrary(files, storage, second.load);
  assert.deepEqual(second.asked, ["/data/b.json", "/data/c.json"]);
  assert.deepEqual(storage.complete(), [["a1", "b1", "c1"]]);
  // Copies kept from earlier use give way to the library; pictures stay.
  assert.deepEqual(
    (await used.keys()).map((r) => r.url),
    ["https://youdu.test/images/x.webp"],
  );
  const third = loader(server);
  await saveLibrary(files, storage, third.load);
  assert.deepEqual(third.asked, []);
});

test("the previous library stays in use until an update is complete", async () => {
  const storage = memoryStorage(),
    before = { "/data/a.json": "a1", "/data/b.json": "b1", "/data/c.json": "same" },
    after = { "/data/a.json": "a2", "/data/b.json": "b2", "/data/c.json": "same" },
    old = [["a1", "b1", "same"]];
  await saveLibrary(await listing(before), storage, loader(before).load);
  const files = await listing(after);
  // Content that does not match the build is never stored.
  await assert.rejects(saveLibrary(files, storage, loader(before).load), /changed/);
  assert.deepEqual(storage.complete(), old);
  storage.full = "/data/b.json";
  await assert.rejects(saveLibrary(files, storage, loader(after).load), {
    name: "QuotaExceededError",
  });
  assert.deepEqual(storage.complete(), old);
  storage.full = null;
  const update = loader(after);
  await saveLibrary(files, storage, update.load);
  // Unchanged files come from the previous version instead of the network.
  assert.deepEqual(update.asked, ["/data/b.json"]);
  assert.deepEqual(storage.complete(), [["a2", "b2", "same"]]);
});
