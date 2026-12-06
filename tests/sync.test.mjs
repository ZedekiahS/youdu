import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { migrateState, backupSnapshot } from "../src/storage-core.js";
import { batchReservations } from "../src/batch-portions.js";
import { removeRecord } from "../src/record-history.js";
import { stampChanges, mergeProfiles, markSynced } from "../src/sync-merge.js";
import { remainingServings } from "../src/workflows.js";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { lanSyncRelay } from "../scripts/lan-sync-relay.mjs";
import recipeFoods from "../src/recipe-foods.json" with { type: "json" };

const base = () =>
  migrateState({ version: 2, profileId: "p1", profile: { name: "我" }, meals: [] });

test("edited recipe ingredients and restoring the original both reach the second device", () => {
  const start = base();
  const sauce = recipeFoods.find((f) => f.id === "tfda-P0700501");
  const draft = {
    servings: 2,
    ingredients: [
      { foodId: "rice", grams: 360 },
      { foodId: sauce.id, grams: 12, snapshot: sauce },
    ],
  };
  const edited = edit(
    start,
    (s) => {
      s.recipeDrafts = { "pepper-pork-rice": draft };
    },
    "T1",
  );
  const remote = mergeProfiles(start, edited, "T2").state;
  assert.deepEqual(remote.recipeDrafts["pepper-pork-rice"], draft);
  const restored = edit(
    edited,
    (s) => {
      delete s.recipeDrafts["pepper-pork-rice"];
    },
    "T3",
  );
  assert.deepEqual(mergeProfiles(remote, restored, "T4").state.recipeDrafts, {});
});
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

// A tiny model of the computer's copy and of LanSync's sync steps.
const relay = () => ({ copy: null, version: 0 });
function pull(device, box) {
  const seen = { copy: box.copy && structuredClone(box.copy), version: box.version };
  if (seen.copy) device.state = mergeProfiles(device.state, seen.copy, "M").state;
  return seen;
}
function push(device, box, seen) {
  if (box.version !== seen.version) return false; // 409: merge again
  box.copy = structuredClone(device.state);
  box.version++;
  markSynced(device.state, box.copy.water);
  return true;
}
function sync(device, box) {
  for (let i = 0; i < 4; i++) if (push(device, box, pull(device, box))) return;
  throw Error("never settled");
}
const day = "2026-12-01";
const addWater = (device, ml, at) =>
  (device.state = edit(device.state, (x) => (x.water[day] = (x.water[day] || 0) + ml), at));
const setWater = (device, ml, at) =>
  (device.state = edit(
    device.state,
    (x) => {
      x.water[day] = ml;
      x.waterCorrected = { ...x.waterCorrected, [day]: true };
    },
    at,
  ));
function pair(ml) {
  const box = relay(),
    a = { state: base() },
    b = { state: null };
  addWater(a, ml, "T0");
  sync(a, box);
  b.state = markSynced(structuredClone(box.copy));
  return { box, a, b };
}

test("water added on both devices is added up, including when they sync at the same time", () => {
  const { box, a, b } = pair(1000);
  addWater(a, 100, "T1");
  addWater(b, 200, "T2");
  // Both read the computer's copy before either sends.
  const seenA = pull(a, box),
    seenB = pull(b, box);
  assert.equal(push(a, box, seenA), true);
  assert.equal(push(b, box, seenB), false, "the computer refuses a copy merged with an old one");
  sync(b, box);
  sync(a, box);
  assert.equal(a.state.water[day], 1300);
  assert.equal(b.state.water[day], 1300);
  sync(b, box);
  sync(a, box);
  assert.equal(a.state.water[day], 1300, "syncing again does not count twice");
});

test("a failed upload does not lose water on the next sync", () => {
  const { box, a, b } = pair(700);
  addWater(b, 100, "T1");
  sync(b, box);
  addWater(a, 0, "T2");
  pull(a, box); // a now shows 800, then its upload fails
  assert.equal(a.state.water[day], 800);
  sync(a, box);
  sync(b, box);
  assert.equal(a.state.water[day], 800);
  assert.equal(b.state.water[day], 800);
});

test("a corrected daily total is taken as it is, not added up", () => {
  const { box, a, b } = pair(500);
  setWater(a, 600, "T1");
  setWater(b, 600, "T2");
  sync(a, box);
  sync(b, box);
  sync(a, box);
  assert.equal(a.state.water[day], 600);
  assert.equal(b.state.water[day], 600);
  // After that, added amounts add up again.
  addWater(a, 100, "T3");
  addWater(b, 50, "T4");
  sync(a, box);
  sync(b, box);
  sync(a, box);
  assert.equal(a.state.water[day], 750);
});

test("upgrading previously synced totals establishes one baseline for future additions", () => {
  const old = edit(base(), (s) => (s.water[day] = 500), "T1");
  assert.equal(mergeProfiles(old, structuredClone(old)).state.water[day], 500);
  old.lastSyncAt = "T2";
  const a = { state: structuredClone(old) },
    b = { state: structuredClone(old) };
  const box = { copy: structuredClone(old), version: 1 };
  sync(a, box);
  sync(b, box);
  assert.equal(box.copy.water[day], 500);
  addWater(a, 100, "T3");
  addWater(b, 100, "T4");
  sync(a, box);
  sync(b, box);
  assert.equal(box.copy.water[day], 700, "two genuine equal increments both count");
});

test("an older family profile cannot release another device's meals", () => {
  const batch = { id: "b", servings: 2 },
    member = { profileId: "fam", meals: [] };
  const meal = { id: "first", batchId: "b", batchPortions: 1, syncAt: "T1" };
  const sent = batchReservations(batch, [{ ...member, meals: [meal] }], { owner: "p1" });
  const phone = { ...base(), batches: [{ ...batch, ...sent }], otherProfiles: { fam: member } };
  assert.equal(remainingServings(phone, "b"), 1);
  assert.deepEqual(batchReservations(phone.batches[0], [member], { owner: "p1" }).syncHeld, {
    fam: 1,
  });
  const exported = backupSnapshot(phone).batches[0];
  assert.equal(exported.reservedPortions, 1);
  assert.equal(exported.syncPortions, undefined);
  member.meals = [meal, { ...meal, id: "second", syncAt: "T2" }];
  assert.equal(remainingServings(phone, "b"), 0);
  assert.equal(remainingServings(phone, "b", "first"), 1);
  member.meals = [member.meals[1]];
  member.deletedRecords = [{ kind: "meals", record: meal, deletedAt: "T3" }];
  const released = batchReservations(phone.batches[0], [member], { owner: "p1" });
  assert.equal(released.syncHeld.fam, 1);
  assert.equal(
    batchReservations(
      { ...batch, ...released },
      [{ ...member, meals: [meal], deletedRecords: [] }],
      { owner: "p1" },
    ).syncHeld.fam,
    1,
  );
});

test("family portions on another device stay held, and are released when deleted there", () => {
  const egg = { id: "egg", basisUnit: "g", nutrients: { kcal: 150 } };
  const batch = {
    id: "b",
    title: "炖菜",
    date: "2026-12-01",
    servings: 2,
    items: [{ foodId: "egg", grams: 200, snapshot: egg }],
  };
  // The computer's copy, as LanSync sends it: the family member ate 1.
  const sent = edit(
    base(),
    (x) => x.batches.push({ ...structuredClone(batch), syncHeld: { fam: 1 } }),
    "T1",
  );
  let phone = mergeProfiles(base(), sent, "T2").state;
  assert.equal(remainingServings(phone, "b"), 1);
  // When the family member's profile is also on the phone, its own meal is
  // counted and the held portion is not counted again.
  const withFamily = {
    ...phone,
    otherProfiles: {
      fam: { profileId: "fam", meals: [{ id: "m", batchId: "b", batchPortions: 1 }] },
    },
  };
  assert.equal(remainingServings(withFamily, "b"), 1);
  // The computer deleted that portion and now sends 0 for the family member.
  const released = edit(sent, (x) => (x.batches[0].syncHeld = { fam: 0 }), "T3");
  phone = mergeProfiles(phone, released, "T4").state;
  assert.equal(remainingServings(phone, "b"), 2);
});

test("the relay keeps sent copies and each device's receipt across a restart", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "youdu-relay-"));
  const handlers = [];
  const fake = { middlewares: { use: (p, fn) => handlers.push(fn) } };
  const call = (fn, method, url, body, headers = {}) =>
    new Promise((resolve) => {
      const req = new http.IncomingMessage();
      Object.assign(req, { method, url, headers: { "x-youdu-sync-code": "111111", ...headers } });
      const responseHeaders = {};
      const res = {
        setHeader: (name, value) => (responseHeaders[name] = value),
        writeHead: (status) => ((res.status = status), res),
        end: (b) => resolve({ status: res.status, body: b, headers: responseHeaders }),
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
    const client = "a".repeat(36),
      upload = "b".repeat(36);
    assert.equal(
      (
        await call(handlers[0], "PUT", "/profiles/p1", body, {
          "x-youdu-client": client,
          "x-youdu-upload": upload,
        })
      ).status,
      200,
    );
    assert.equal((await call(handlers[0], "PUT", "/profiles/p1", body)).status, 200);
    // A copy that cannot be written to disk is reported as a failure.
    const broken = [];
    lanSyncRelay(
      { middlewares: { use: (p, fn) => broken.push(fn) } },
      { code: "111111", dir: path.join(dir, "p1.json", "x") },
    );
    await writeFile(path.join(dir, "p1.json"), "not a folder");
    assert.equal((await call(broken[0], "PUT", "/profiles/p1", body)).status, 507);
    assert.equal((await call(broken[0], "GET", "/profiles/p1")).status, 404);
    lanSyncRelay(fake, { code: "111111", dir });
    const restored = await call(handlers[1], "GET", "/profiles/p1", undefined, {
      "x-youdu-client": client,
    });
    assert.equal(restored.headers["x-youdu-receipt"], upload);
    const list = JSON.parse((await call(handlers[1], "GET", "/profiles")).body);
    assert.deepEqual(
      list.map((x) => x.id),
      ["p1"],
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
