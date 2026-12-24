import test from "node:test";
import assert from "node:assert/strict";
import { saveLibrary, sha256 } from "../src/offline-library.js";

function memoryCache() {
  const data = new Map();
  return {
    data,
    match: async (path) => (data.has(path) ? new Response(data.get(path)) : undefined),
    keys: async () => [...data.keys()].map((path) => ({ url: "https://youdu.test" + path })),
    put: async (path, response) => void data.set(path, await response.text()),
  };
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
    cache = memoryCache();
  await assert.rejects(saveLibrary(files, cache, loader(server, "/data/b.json").load));
  assert.equal(cache.data.get("/data/a.json"), "a1");
  const second = loader(server);
  await saveLibrary(files, cache, second.load);
  assert.deepEqual(second.asked, ["/data/b.json", "/data/c.json"]);
  const third = loader(server);
  await saveLibrary(files, cache, third.load);
  assert.deepEqual(third.asked, []);
  // A file the browser dropped is fetched again.
  cache.data.delete("/data/c.json");
  await saveLibrary(files, cache, third.load);
  assert.deepEqual(third.asked, ["/data/c.json"]);
});

test("a library update replaces outdated files only once all of them arrived", async () => {
  const cache = memoryCache(),
    before = { "/data/a.json": "a1", "/data/b.json": "b1", "/data/c.json": "same" },
    after = { "/data/a.json": "a2", "/data/b.json": "b2", "/data/c.json": "same" };
  await saveLibrary(await listing(before), cache, loader(before).load);
  const files = await listing(after);
  await assert.rejects(saveLibrary(files, cache, loader(after, "/data/b.json").load));
  assert.equal(cache.data.get("/data/a.json"), "a1");
  // Content that does not match the build is never stored.
  await assert.rejects(saveLibrary(files, cache, loader(before).load), /changed/);
  const update = loader(after);
  await saveLibrary(files, cache, update.load);
  assert.deepEqual(update.asked, ["/data/a.json", "/data/b.json"]);
  assert.deepEqual([cache.data.get("/data/a.json"), cache.data.get("/data/b.json")], ["a2", "b2"]);
});
