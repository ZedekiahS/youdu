import test from "node:test";
import assert from "node:assert/strict";
import { backupSnapshot, migrateState, packState, unpackState } from "../src/storage-core.js";
import { removeRecord, restoreRecord, reviseRecord } from "../src/record-history.js";
import {
  acknowledgeUpload,
  markSynced,
  mergeProfiles,
  stampChanges,
  waterCorrectionStamps,
} from "../src/sync-merge.js";

const day = "2026-12-26";
const at = (seconds) => new Date(Date.parse(day + "T12:00:00Z") + seconds * 1000).toISOString();
function baseline() {
  const p = migrateState({
    version: 2,
    profileId: "shared",
    profile: { name: "小林" },
    meals: [],
    water: { [day]: 500 },
    weights: [{ id: "w", date: day, value: 68 }],
  });
  return markSynced(p, p.water, at(0));
}
function edit(prev, seconds, change) {
  const next = structuredClone(prev);
  change(next);
  stampChanges(prev, next, at(seconds));
  return next;
}
function receive(local, other, seconds) {
  const { state } = mergeProfiles(local, backupSnapshot(other), at(seconds));
  return markSynced(state, state.water, at(seconds));
}

function correct(p, total, id) {
  p.water[day] = total;
  p.waterCorrected = { [day]: id };
}
function afterLostReceipt({ legacy = false, secondCorrection = false } = {}) {
  const initial = baseline();
  let a = edit(initial, 1, (p) => correct(p, 600, legacy ? true : "first"));
  // A's upload committed. B got the new total, but only A missed the reply.
  const corrections = legacy ? { [day]: at(1) } : waterCorrectionStamps(a);
  a.syncPendingUploads = [{ id: "sent", water: { ...a.water }, corrections }];
  let b = receive(initial, a, 2);
  assert.equal(b.water[day], 600);
  a = migrateState(unpackState(packState(a)));
  if (!secondCorrection) a = edit(a, 3, (p) => (p.water[day] += 50));
  b = edit(b, 4, (p) => (p.water[day] += 100));
  markSynced(b, b.water, at(4));
  if (secondCorrection) a = edit(a, 5, (p) => correct(p, 650, "second"));
  acknowledgeUpload(a, "sent");
  a = receive(a, b, 6);
  b = receive(b, a, 7);
  return [a.water[day], b.water[day], receive(a, b, 8).water[day]];
}
test("a lost reply for a corrected total still lets both devices add water after reload", () => {
  assert.deepEqual(afterLostReceipt(), [750, 750, 750]);
});
test("an addition after upgrading honors the earlier version's pending correction receipt", () => {
  assert.deepEqual(afterLostReceipt({ legacy: true }), [750, 750, 750]);
});
test("an older reply cannot turn a second explicit water total into an addition", () => {
  assert.deepEqual(afterLostReceipt({ secondCorrection: true }), [650, 650, 650]);
});

const weigh = (p, seconds, value) =>
  edit(p, seconds, (s) => reviseRecord(s, "weights", "w", { value }, at(seconds)));
const fastDevice = () => backupSnapshot(weigh(baseline(), 61, 69));
function roundTrip(a, b) {
  const sent = receive(b, a, 5);
  const returned = receive(a, sent, 66);
  return [sent, returned, receive(sent, returned, 7)];
}
test("an edit to a received reading survives a clock one minute behind its author", () => {
  const a = fastDevice();
  const b = receive(baseline(), a, 2);
  assert.equal(b.weights[0].value, 69);
  for (const p of roundTrip(a, weigh(b, 3, 70))) {
    assert.deepEqual(
      p.weights.map((w) => w.value),
      [70],
    );
    assert.equal(p.weights[0].corrections.at(-1).before.value, 69);
  }
});
test("an unsent edit saved by the old app can predate the version it corrected", () => {
  const a = fastDevice();
  const b = receive(baseline(), a, 2);
  reviseRecord(b, "weights", "w", { value: 70 }, at(3));
  b.weights[0].syncAt = at(3);
  b.syncEdits = { "weights:w": { from: at(61), at: at(3) } };
  for (const p of roundTrip(a, migrateState(unpackState(packState(b))))) {
    assert.equal(p.weights[0].value, 70);
  }
});
const removeWeight = (p, seconds) =>
  edit(p, seconds, (s) => removeRecord(s, "weights", "w", at(seconds)));
test("the slower device can delete a received reading and keep it recoverable on both sides", () => {
  const a = fastDevice();
  const b = removeWeight(receive(baseline(), a, 2), 3);
  for (const p of roundTrip(a, b)) {
    assert.equal(p.weights.length, 0);
    assert.equal(p.deletedRecords.length, 1);
    restoreRecord(p, "weights", "w");
    assert.equal(p.weights[0].value, 69);
  }
});
test("restoring a deletion from the faster device brings the same record back once", () => {
  const previous = fastDevice();
  const a = removeWeight(previous, 62);
  const b = receive(previous, a, 3);
  assert.equal(b.weights.length, 0);
  const restored = edit(b, 4, (s) => restoreRecord(s, "weights", "w"));
  for (const p of roundTrip(a, restored)) {
    assert.equal(p.weights.length, 1);
    assert.equal(p.weights[0].value, 69);
    assert.equal(p.deletedRecords.length, 0);
  }
});
test("clock skew cannot silently settle simultaneous edits to the same received weight", () => {
  const previous = fastDevice();
  const a = weigh(previous, 63, 71);
  const b = weigh(receive(baseline(), previous, 2), 3, 70);
  assert.throws(
    () => mergeProfiles(b, backupSnapshot(a), at(4)),
    (e) => {
      assert.deepEqual(
        e.recordConflicts[0].options.map((o) => o.record.value),
        [70, 71],
      );
      return true;
    },
  );
});
