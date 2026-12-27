import test from "node:test";
import assert from "node:assert/strict";
import {
  migrateState,
  backupSnapshot,
  validateBackup,
  asNewProfile,
  packState,
  unpackState,
} from "../src/storage-core.js";
import {
  mergeProfiles,
  stampChanges,
  markSynced,
  acknowledgeUpload,
  waterCorrectionStamps,
} from "../src/sync-merge.js";
import {
  removeRecord,
  reviseRecord,
  restoreRecord,
  undoRecordCorrection,
} from "../src/record-history.js";
const day = "2026-12-27",
  at = (n) => new Date(Date.parse(day + "T06:00:00Z") + n * 1000).toISOString();
const start = () =>
  markSynced(
    migrateState({
      version: 2,
      profileId: "pair",
      profile: { name: "回归" },
      meals: [],
      weights: [{ id: "w", date: day, value: 68 }],
      water: { [day]: 500 },
    }),
  );
const edit = (s, n, fn) => {
  const p = structuredClone(s);
  fn(p);
  stampChanges(s, p, at(n));
  return p;
};
const backup = (p) => ({ format: "youdu-backup", version: 2, state: backupSnapshot(p), files: [] });
const copy = (p) => validateBackup(backup(p)).state;
const receive = (a, b, choices = new Map()) =>
  mergeProfiles(a, copy(b), at(12), [], choices, { reviewWeights: true, reviewWater: true }).state;
function sent(s) {
  s.syncPendingUploads = [
    {
      id: "ack",
      water: { ...s.water },
      corrections: waterCorrectionStamps(s),
      edits: Object.fromEntries(Object.entries(s.syncEdits || {}).map(([k, v]) => [k, v.at])),
    },
  ];
  acknowledgeUpload(s, "ack");
  return s;
}
const correct = (s, n, ml) =>
  edit(s, n, (p) => {
    if (ml) p.water[day] = ml;
    else delete p.water[day];
    p.waterCorrected = { [day]: "reset" + n };
  });
const drink = (s, n, ml) => edit(s, n, (p) => (p.water[day] = (p.water[day] || 0) + ml));
test("same water correction and subsequent drinks are kept even if a total returned to the original value", () => {
  for (const [base, extraA, extraB] of [
    [250, 0, 250],
    [250, 250, 250],
    [250, 150, 250],
    [0, 500, 100],
    [300, 100, 100],
    [250, 0, 0],
  ]) {
    for (const reverse of [false, true]) {
      const s = start();
      let a = correct(s, 1, base),
        b = correct(s, 2, base);
      if (extraA) a = drink(a, 3, extraA);
      if (extraB) b = drink(b, 4, extraB);
      if (reverse) [a, b] = [b, a];
      a = sent(receive(a, s));
      a = sent(receive(a, a));
      b = receive(migrateState(unpackState(packState(b))), a);
      const retry = sent(receive(b, a));
      const back = sent(receive(a, retry));
      assert.deepEqual(
        [b, retry, back].map((p) => p.water[day] || 0),
        Array(3).fill(base + extraA + extraB),
        JSON.stringify({ base, extraA, extraB, reverse }),
      );
    }
  }
});
function review(a, b, kind) {
  let group;
  assert.throws(
    () => receive(a, b),
    (e) => {
      group = e.recordConflicts?.find((g) => g.kind === kind);
      return !!group;
    },
  );
  return (value) => receive(a, b, new Map([[group.key, value]]));
}
test("different corrections cannot be collapsed just because a drink makes the totals equal", () => {
  const s = start(),
    a = correct(s, 1, 350),
    b = drink(correct(s, 2, 250), 3, 100);
  const pick = review(a, b, "water");
  assert.equal(pick("local").water[day], 350);
});
test("a concurrent deletion asks first, and either choice retains the corrected reading and undo history", () => {
  const s = start(),
    a = edit(s, 1, (p) => reviseRecord(p, "weights", "w", { value: 66.4 }, at(1))),
    b = edit(s, 2, (p) => removeRecord(p, "weights", "w", at(2)));
  for (const [local, other] of [
    [a, b],
    [b, a],
  ]) {
    const pick = review(local, other, "weights");
    for (const choice of ["keep", "delete"]) {
      const result = sent(pick(choice));
      const again = sent(receive(sent(structuredClone(other)), result));
      for (const state of [result, again]) {
        const restored = asNewProfile(backup(state), "restored", () => "id").state;
        assert.equal(restored.weights.length, choice === "keep" ? 1 : 0);
        if (choice === "delete") restoreRecord(restored, "weights", "w");
        assert.equal(restored.weights[0].value, 66.4);
        undoRecordCorrection(restored, "weights", "w");
        assert.equal(restored.weights[0].value, 68);
      }
    }
  }
  assert.equal(a.weights[0].value, 66.4);
  assert.equal(b.deletedRecords[0].record.value, 68);
});
test("legacy deletion without syncEdits can recover a corrected version from the other device", () => {
  const s = start(),
    a = edit(s, 1, (p) => reviseRecord(p, "weights", "w", { value: 66.4 }, at(1))),
    b = edit(s, 2, (p) => removeRecord(p, "weights", "w", at(2)));
  const preserved = review(copy(b), copy(a), "weights")("delete");
  restoreRecord(preserved, "weights", "w");
  assert.equal(preserved.weights[0].value, 66.4);
  const gone = edit(a, 3, (p) => removeRecord(p, "weights", "w", at(3)));
  const next = receive(s, gone);
  assert.equal(next.weights.length, 0);
  assert.equal(next.deletedRecords[0].record.value, 66.4);
  const stale = edit(s, 4, (p) => removeRecord(p, "weights", "w", at(4)));
  for (const [one, two] of [
    [stale, gone],
    [gone, stale],
  ]) {
    const combined = copy(receive(one, two));
    restoreRecord(combined, "weights", "w");
    assert.equal(combined.weights[0].value, 66.4);
    undoRecordCorrection(combined, "weights", "w");
    assert.equal(combined.weights[0].value, 68);
  }
});

test("a second correction before deletion remains available after the conflict is resolved", () => {
  const s = start(),
    a = edit(s, 1, (p) => reviseRecord(p, "weights", "w", { value: 66.4 }, at(1))),
    b = edit(s, 2, (p) => reviseRecord(p, "weights", "w", { value: 67 }, at(2)));
  const stale = edit(b, 3, (p) => removeRecord(p, "weights", "w", at(3)));
  const merged = review(a, stale, "weights")("delete");
  delete a.weights[0].ownerId;
  const recovered = copy(receive(a, merged));
  restoreRecord(recovered, "weights", "w");
  assert.equal(recovered.weights[0].value, 66.4);
  undoRecordCorrection(recovered, "weights", "w");
  assert.equal(recovered.weights[0].value, 67);
  undoRecordCorrection(recovered, "weights", "w");
  assert.equal(recovered.weights[0].value, 68);
});
