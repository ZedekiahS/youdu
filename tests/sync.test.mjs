import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { migrateState } from "../src/storage-core.js";
import { removeRecord } from "../src/record-history.js";
import { stampChanges, mergeProfiles, markSynced } from "../src/sync-merge.js";
import { remainingServings } from "../src/workflows.js";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { lanSyncRelay } from "../scripts/lan-sync-relay.mjs";

const base = () =>
  migrateState({ version: 2, profileId: "p1", profile: { name: "我" }, meals: [] });
// One local save: copy, change, stamp (what Shell's save does).
function edit(prev, fn, at) {
  const next = structuredClone(prev);
  fn(next);
  stampChanges(prev, next, at);
  return next;
}
const weight = (id, date, value) => ({ id, date, value, source: "手动记录" });

test("saves stamp changed records and leave tombstones only for permanent removals", () => {
  let s = edit(base(), (x) => x.weights.push(weight("w1", "2026-12-01", 70)), "T1");
  assert.equal(s.weights[0].syncAt, "T1");
  s = edit(s, (x) => x.reports.push({ id: "r1", name: "a.pdf", type: "application/pdf" }), "T2");
  s = edit(s, (x) => (x.water["2026-12-01"] = 500), "T3");
  assert.equal(s.syncStamps["water:2026-12-01"], "T3");
  assert.equal(s.weights[0].syncAt, "T1", "untouched records keep their stamp");
  s = edit(s, (x) => removeRecord(x, "weights", "w1", "T4"), "T4");
  assert.deepEqual(s.syncTombstones, [], "a recoverable deletion is not a tombstone");
  s = edit(s, (x) => (x.reports = []), "T5");
  assert.deepEqual(s.syncTombstones, [{ kind: "reports", id: "r1", at: "T5" }]);
});

test("merge keeps both devices' new records and the newer side of each change", () => {
  const start = edit(base(), (x) => x.weights.push(weight("w1", "2026-12-01", 70)), "T1");
  const phone = edit(
    start,
    (x) => {
      x.weights.push(weight("w2", "2026-12-02", 69.5));
      x.water["2026-12-02"] = 750;
    },
    "T3",
  );
  const pc = edit(
    start,
    (x) => {
      x.weights[0].value = 70.4;
      x.water["2026-12-02"] = 250;
      x.profile.name = "电脑上改的名字";
    },
    "T2",
  );
  const { state, counts } = mergeProfiles(pc, phone, "T9");
  assert.deepEqual(
    state.weights.map((w) => [w.id, w.value]),
    [
      ["w1", 70.4],
      ["w2", 69.5],
    ],
  );
  assert.equal(state.water["2026-12-02"], 1000, "both devices added water that day");
  assert.equal(state.profile.name, "电脑上改的名字", "only the computer changed the name");
  assert.deepEqual(counts, { added: 1, updated: 0, removed: 0 });
  // Merging the result back on the phone converges to the same records.
  const back = mergeProfiles(phone, state, "T10").state;
  assert.deepEqual(back.weights, state.weights);
  assert.equal(back.profile.name, "电脑上改的名字");
});

test("a deletion on one device reaches the other, unless the record was edited later", () => {
  const start = edit(base(), (x) => x.weights.push(weight("w1", "2026-12-01", 70)), "T1");
  const phone = edit(start, (x) => removeRecord(x, "weights", "w1", "T2"), "T2");
  const merged = mergeProfiles(start, phone, "T9").state;
  assert.equal(merged.weights.length, 0);
  assert.equal(merged.deletedRecords[0].record.id, "w1", "still recoverable");
  const editedLater = edit(start, (x) => (x.weights[0].value = 71), "T3");
  assert.equal(mergeProfiles(editedLater, phone, "T9").state.weights[0].value, 71);
  const gone = edit(start, (x) => (x.reports = [{ id: "r1", name: "a", type: "image/png" }]), "T1");
  const deleted = edit(gone, (x) => (x.reports = []), "T5");
  assert.equal(mergeProfiles(gone, deleted, "T9").state.reports.length, 0);
});

test("two weights for the same day keep the newer one and keep the other recoverable", () => {
  const pc = edit(base(), (x) => x.weights.push(weight("a", "2026-12-03", 70)), "T1");
  const phone = edit(base(), (x) => x.weights.push(weight("b", "2026-12-03", 69)), "T2");
  const { state } = mergeProfiles(pc, phone, "T9");
  assert.deepEqual(
    state.weights.map((w) => w.id),
    ["b"],
  );
  assert.equal(state.deletedRecords[0].record.id, "a");
});

test("merging refuses a different profile", () => {
  assert.throws(() => mergeProfiles(base(), { ...base(), profileId: "p2" }), /不是同一个档案/);
});

test("the relay needs the sync code and keeps copies apart per space", async () => {
  const handlers = [];
  const server = http.createServer((req, res) => {
    const [prefix, fn] = handlers[0];
    if (!req.url.startsWith(prefix)) return res.writeHead(404).end();
    req.url = req.url.slice(prefix.length) || "/";
    fn(req, res);
  });
  lanSyncRelay(
    { middlewares: { use: (p, fn) => handlers.push([p, fn]) } },
    { code: "123456", dir: false },
  );
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${server.address().port}/__youdu-sync/`;
  const go = (path, code = "123456", init = {}) =>
    fetch(url + path, { ...init, headers: { "x-youdu-sync-code": code } });
  try {
    assert.equal((await go("status", "000000")).status, 401);
    assert.equal((await go("status")).status, 200);
    const body = JSON.stringify({
      format: "youdu-backup",
      state: { profileId: "p1", profile: { name: "我" } },
    });
    assert.equal((await go("profiles/p1", "123456", { method: "PUT", body })).status, 200);
    assert.equal((await go("profiles/p2", "123456", { method: "PUT", body })).status, 400);
    assert.equal(await (await go("profiles/p1")).text(), body);
    assert.equal((await go("profiles/p1?space=qa")).status, 404, "QA store is separate");
    const list = await (await go("profiles")).json();
    assert.deepEqual(
      list.map((x) => [x.id, x.name]),
      [["p1", "我"]],
    );
  } finally {
    server.close();
  }
});

test("a day marked complete on one device asks again when the other added a meal", () => {
  const egg = {
    id: "egg",
    basisUnit: "g",
    nutrients: { kcal: 150, protein: 12, fat: 10, carbs: 1, fiber: 0, sodium: 140 },
  };
  const meal = (id) => ({
    id,
    date: "2026-12-01",
    meal: "午餐",
    title: "蛋",
    items: [{ foodId: "egg", grams: 100, snapshot: egg }],
  });
  const start = edit(base(), (x) => x.meals.push(meal("m1")), "T1");
  const pc = edit(start, (x) => (x.completeness["2026-12-01"] = "complete"), "T3");
  const phone = edit(start, (x) => x.meals.push(meal("m2")), "T2");
  assert.equal(mergeProfiles(pc, phone, "T9").state.completeness["2026-12-01"], "review");
  assert.equal(mergeProfiles(phone, pc, "T9").state.completeness["2026-12-01"], "review");
  const quiet = edit(start, (x) => (x.water["2026-12-01"] = 100), "T2");
  assert.equal(mergeProfiles(pc, quiet, "T9").state.completeness["2026-12-01"], "complete");
});

test("water added on both devices is added up, not overwritten", () => {
  const start = markSynced(
    edit(base(), (x) => (x.water["2026-12-01"] = 0), "T1"),
    "T1",
  );
  const pc = edit(start, (x) => (x.water["2026-12-01"] = 250), "T2");
  const phone = edit(start, (x) => (x.water["2026-12-01"] = 250), "T3");
  // The computer syncs first (the computer's copy on the relay is still `start`),
  // then the phone, then the computer again.
  const pcSent = mergeProfiles(pc, start, "T4").state;
  assert.equal(pcSent.water["2026-12-01"], 250);
  const onPhone = mergeProfiles(phone, pcSent, "T5").state;
  assert.equal(onPhone.water["2026-12-01"], 500);
  // The computer then takes the phone's merged copy without counting twice.
  assert.equal(mergeProfiles(pcSent, onPhone, "T6").state.water["2026-12-01"], 500);
  // A later correction on one side wins over the agreed amount.
  const fixed = edit(onPhone, (x) => (x.water["2026-12-01"] = 300), "T6");
  assert.equal(mergeProfiles(onPhone, fixed, "T7").state.water["2026-12-01"], 300);
});

test("family portions held on another device stay reserved after sync", () => {
  const egg = { id: "egg", basisUnit: "g", nutrients: { kcal: 150 } };
  const batch = {
    id: "b",
    title: "炖菜",
    date: "2026-12-01",
    servings: 2,
    items: [{ foodId: "egg", grams: 200, snapshot: egg }],
    syncHeld: { pc: 1 },
  };
  const pcCopy = edit(base(), (x) => x.batches.push(structuredClone(batch)), "T1");
  // The phone received the batch with the computer's family portion held.
  const phone = mergeProfiles(base(), pcCopy, "T2", { device: "phone" }).state;
  assert.equal(remainingServings(phone, "b"), 1);
  // Back on the computer its own entry is dropped: it counts its own profiles directly.
  const back = mergeProfiles(pcCopy, phone, "T3", { device: "pc" }).state;
  assert.equal(back.batches[0].syncHeld, undefined);
});

test("the relay keeps sent copies across a restart", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "youdu-relay-"));
  const handlers = [];
  const fake = { middlewares: { use: (p, fn) => handlers.push(fn) } };
  const call = (fn, method, url, body) =>
    new Promise((resolve) => {
      const req = new http.IncomingMessage();
      Object.assign(req, { method, url, headers: { "x-youdu-sync-code": "111111" } });
      const res = {
        writeHead: (status) => ((res.status = status), res),
        end: (b) => resolve({ status: res.status, body: b }),
      };
      fn(req, res);
      if (body) req.push(body);
      req.push(null);
    });
  try {
    lanSyncRelay(fake, { code: "111111", dir });
    const body = JSON.stringify({
      format: "youdu-backup",
      state: { profileId: "p1", profile: { name: "我" } },
    });
    assert.equal((await call(handlers[0], "PUT", "/profiles/p1", body)).status, 200);
    lanSyncRelay(fake, { code: "111111", dir });
    const list = JSON.parse((await call(handlers[1], "GET", "/profiles")).body);
    assert.deepEqual(
      list.map((x) => x.id),
      ["p1"],
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
