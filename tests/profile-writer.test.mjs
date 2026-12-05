import test from "node:test";
import assert from "node:assert/strict";
import { createProfileWriter } from "../src/profile-writer.js";

// Drive the IndexedDB open/upgrade/close events in a prescribed order so that
// both applicants see the same version before the browser grants one upgrade.
function setup(t) {
  const requests = [];
  let receipt;
  const previous = Object.getOwnPropertyDescriptor(globalThis, "indexedDB");
  Object.defineProperty(globalThis, "indexedDB", {
    configurable: true,
    value: {
      open(name, version) {
        const request = {
          version,
          complete(actualVersion, upgraded = false) {
            const reading = { result: receipt };
            const store = {
              get: () => reading,
              put(value) {
                receipt = value;
              },
            };
            const tx = { objectStore: () => store, abort() {} };
            const db = {
              version: actualVersion,
              closed: false,
              close() {
                this.closed = true;
              },
              objectStoreNames: { contains: () => true },
              transaction: () => tx,
            };
            this.result = db;
            this.transaction = tx;
            if (upgraded) {
              this.onupgradeneeded();
              reading.onsuccess?.();
            }
            this.onsuccess();
            return db;
          },
        };
        requests.push(request);
        return request;
      },
    },
  });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, "indexedDB", previous);
    else delete globalThis.indexedDB;
  });
  return requests;
}

test("only the actual upgrader owns writes when two tabs request the same version", (t) => {
  const requests = setup(t),
    a = createProfileWriter("qa"),
    b = createProfileWriter("qa");
  let aState, bState;
  a.start((s) => {
    aState = s;
  });
  b.start((s) => {
    bState = s;
  });
  requests[0].complete(3);
  requests[1].complete(3);
  assert.deepEqual(
    requests.slice(2).map((r) => r.version),
    [4, 4],
  );
  const owner = requests[2].complete(4, true),
    other = requests[3].complete(4);
  assert.equal(aState, "editing");
  assert.equal(bState, "other");
  assert.equal(a.token, owner);
  assert.equal(b.token, null);
  assert.equal(other.closed, true);
  b.acquire();
  requests[4].complete(4);
  owner.onversionchange();
  assert.equal(aState, "other");
  assert.equal(a.token, null);
  assert.equal(owner.closed, true);
  requests[5].complete(5, true);
  assert.equal(bState, "editing");
  assert.ok(b.token);
});

test("handoff waits for an in-flight file operation, and pagehide invalidates its save token before rollback", async (t) => {
  const requests = setup(t);
  for (const leaving of [false, true]) {
    const writer = createProfileWriter("qa");
    writer.start(() => {});
    const first = requests.at(-1).complete(1, true),
      token = writer.token;
    let resume;
    const done = writer.withFiles(async () => {
      await new Promise((resolve) => {
        resume = resolve;
      });
      return writer.token === token;
    });
    if (leaving) writer.stop();
    else first.onversionchange();
    assert.equal(first.closed, false);
    await assert.rejects(
      writer.withFiles(async () => {}),
      /编辑权/,
    );
    resume();
    assert.equal(await done, !leaving);
    assert.equal(first.closed, true);
    assert.equal(writer.token, null);
  }
});

test("the next writer rejects a stale renderer cache until the preceding commit arrives; a receipt only applies to its own handoff", async (t) => {
  const requests = setup(t),
    a = createProfileWriter("qa"),
    b = createProfileWriter("qa"),
    c = createProfileWriter("qa");
  a.start(() => {});
  requests.at(-1).complete(1, true);
  a.persist(7, () => {});
  a.stop();
  b.start(() => {});
  requests.at(-1).complete(1);
  requests.at(-1).complete(2, true);
  assert.equal(b.acceptRevision(6), false);
  await assert.rejects(
    b.withFiles(() => {}),
    /编辑权/,
  );
  assert.equal(b.acceptRevision(7), true);
  assert.equal(await b.withFiles(() => 42), 42);
  b.stop();
  c.start(() => {});
  requests.at(-1).complete(3);
  requests.at(-1).complete(4, true);
  assert.equal(c.acceptRevision(0), true);
});

test("a third tab inherits the preceding fence even if the middle tab never observed the update or canceled its upgrade", (t) => {
  const requests = setup(t);
  for (const canceled of [false, true]) {
    const a = createProfileWriter("qa"),
      b = createProfileWriter("qa"),
      c = createProfileWriter("qa");
    a.start(() => {});
    requests.at(-1).complete(1, true);
    a.persist(7, () => {});
    a.stop();
    b.start(() => {});
    requests.at(-1).complete(1);
    if (canceled) b.stop();
    requests.at(-1).complete(2, true);
    if (!canceled) {
      assert.equal(b.acceptRevision(6), false);
      b.stop();
    }
    c.start(() => {});
    requests.at(-1).complete(2);
    requests.at(-1).complete(3, true);
    assert.equal(c.acceptRevision(6), false);
    assert.equal(c.acceptRevision(7), true);
    c.stop();
  }
});
