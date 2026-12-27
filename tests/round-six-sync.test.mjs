import test from "node:test";
import assert from "node:assert/strict";
import { migrateState, backupSnapshot, validateBackup } from "../src/storage-core.js";
import { stageReportDeletion, finishReportDeletion } from "../src/report-management.js";
import { mergeProfiles, markSynced, stampChanges } from "../src/sync-merge.js";
import { removeRecord, restoreRecord, reviseRecord } from "../src/record-history.js";
import { withReports } from "../src/report-conflicts.js";

const day = "2026-12-19";
const at = (n) => day + "T10:00:0" + n + ".000Z";
const base = () =>
  markSynced(
    migrateState({
      version: 2,
      profileId: "pair",
      profile: { name: "小周", height: 170 },
      water: { [day]: 500 },
      meals: [],
    }),
  );
function edit(s, n, change) {
  const p = structuredClone(s);
  change(p);
  stampChanges(s, p, at(n));
  return p;
}
const copy = (p) => backupSnapshot(p);
const send = (p, box) => {
  const { state } = mergeProfiles(p, box.state, at(7), [], new Map(), { reviewWater: true });
  box.state = copy(state);
  delete state.syncEdits;
  return markSynced(state);
};
const correct = (p, v, n = 1) =>
  edit(p, n, (x) => {
    x.waterCorrected = { [day]: "change" + n };
    if (v) x.water[day] = v;
    else delete x.water[day];
  });
test("correcting an old total and adding a new drink are independent of order, retries and clearing to zero", () => {
  for (const amount of [300, 0])
    for (const reverse of [false, true])
      for (const twice of [false, true]) {
        const s = base(),
          box = { state: copy(s) };
        let [a, b] = [correct(s, amount), edit(s, 2, (x) => (x.water[day] += 100))];
        if (reverse) [a, b] = [b, a];
        a = send(a, box);
        if (twice) a = send(a, box);
        b = send(b, box);
        a = send(a, box);
        b = send(b, box);
        assert.deepEqual(
          [a.water[day], b.water[day]],
          [amount + 100, amount + 100],
          JSON.stringify({ amount, reverse, twice }),
        );
      }
});
test("an acknowledged correction stays distinguishable from an equal extra drink", () => {
  const s = base(),
    box = { state: copy(s) };
  let a = send(correct(s, 600), box);
  a = send(a, box);
  assert.equal(a.water[day], 600);
  assert.equal(send(correct(s, 600, 2), box).water[day], 600);
});
function review(local, remote, kind) {
  let group;
  const resolve = (choices) =>
    mergeProfiles(local, remote, at(6), [], choices, { reviewWater: true });
  assert.throws(
    () => resolve(new Map()),
    (err) => {
      group = err.recordConflicts?.find((g) => g.kind === kind);
      return !!group;
    },
  );
  return (value) => resolve(new Map([[group.key, value]]));
}
test("two different totals or an earlier drink require review, without changing either input", () => {
  const s = base(),
    a = correct(s, 300, 3),
    b = correct(s, 450, 2);
  const choose = review(a, copy(b), "water");
  assert.equal(choose("local").state.water[day], 300);
  assert.equal(choose("remote").state.water[day], 450);
  const earlier = edit(s, 1, (x) => (x.water[day] += 100));
  assert.equal(review(a, copy(earlier), "water")("sum").state.water[day], 400);
  assert.equal(a.water[day], 300);
  assert.equal(earlier.water[day], 600);
});
test("profile fields merge separately and a concurrent change to the same field is reviewed", () => {
  const s = base();
  const a = edit(s, 1, (x) => (x.profile.targetWeight = 64));
  const b = edit(s, 2, (x) => {
    x.profile.height = 172;
    x.profile.birthYear = null;
  });
  for (const [local, remote] of [
    [a, b],
    [b, a],
  ]) {
    const { state } = mergeProfiles(local, copy(remote));
    assert.equal(state.profile.height, 172);
    assert.equal(state.profile.targetWeight, 64);
  }
  const c = edit(s, 3, (x) => (x.profile.targetWeight = 68));
  const resolve = review(c, copy(a), "profile");
  assert.equal(resolve("remote").state.profile.targetWeight, 64);
  assert.equal(resolve("local").state.profile.targetWeight, 68);
});
const row = {
  id: "i",
  reportId: "r",
  date: day,
  name: "测试指标",
  unit: "U",
  value: 3,
  comparator: "=",
  confirmed: true,
};
test("a report deleted while the other device adds indicators can be deferred or explicitly recovered on either device", () => {
  const s = base();
  s.reports = [{ id: "r", name: "复查.png", date: day }];
  const a = edit(s, 2, (x) => {
    stageReportDeletion(x, x.profileId, "r");
    finishReportDeletion(x, x.profileId, "r");
    x.weights.push({ id: "w", date: day, value: 60 });
  });
  const b = edit(s, 1, (x) => x.indicators.push({ ...row }));
  for (const [local, remote] of [
    [a, b],
    [b, a],
  ]) {
    const resolve = review(local, copy(remote), "reports");
    const later = resolve("later");
    assert.equal(later.state.weights.length, 1);
    assert.equal(later.holdReports, true);
    assert.deepEqual(later.state.reports, local.reports);
    const sent = withReports(later.state, remote);
    assert.deepEqual(sent.reports, remote.reports);
    assert.deepEqual(sent.indicators, remote.indicators);
    assert.equal(sent.weights.length, 1);
    const restored = resolve("keep").state;
    assert.equal(restored.indicators[0].reportId, restored.reports[0].id);
    assert.equal(mergeProfiles(a, copy(restored)).state.indicators.length, 1);
    assert.equal(mergeProfiles(b, copy(restored)).state.reports.length, 1);
  }
});
test("an edited then removed reading remains restorable after the other side deleted the original", () => {
  const p = base();
  p.reports = [{ id: "r", name: "复查.png", date: day }];
  p.indicators = [{ ...row }];
  const drop = (x) => {
    stageReportDeletion(x, x.profileId, "r");
    finishReportDeletion(x, x.profileId, "r");
  };
  const a = edit(p, 4, drop);
  assert.equal(mergeProfiles(p, copy(a)).state.reports.length, 0);
  const revised = edit(p, 1, (x) => reviseRecord(x, "indicators", "i", { value: 5 }, at(1)));
  assert.equal(review(a, copy(revised), "reports")("keep").state.indicators[0].value, 5);
  const b = edit(revised, 2, (x) => removeRecord(x, "indicators", "i", at(2)));
  const held = review(b, copy(a), "reports")("later");
  assert.equal(held.state.deletedRecords.length, 1);
  const kept = review(b, copy(a), "reports")("keep").state;
  const received = mergeProfiles(a, copy(kept)).state;
  assert.equal(received.indicators.length, 0);
  const restored = edit(received, 7, (x) => restoreRecord(x, "indicators", "i"));
  assert.equal(restored.indicators[0].value, 5);
  assert.equal(restored.indicators[0].corrections[0].before.value, 3);
  const goneAgain = edit(restored, 8, drop);
  assert.equal(mergeProfiles(restored, copy(goneAgain)).state.reports.length, 0);
});
test("old indicators with missing metadata stay recoverable without being falsely linked or confirmed", () => {
  const p = base();
  p.indicators = [{ ...row, corrections: [{ before: { ...row, value: 1 }, at: at(1) }] }];
  p.deletedRecords = [{ kind: "indicators", deletedAt: at(2), record: { ...row, id: "gone" } }];
  const saved = validateBackup({ format: "youdu-backup", version: 2, state: p, files: [] }).state;
  const reloaded = mergeProfiles(base(), copy(saved)).state;
  for (const i of [
    reloaded.indicators[0],
    reloaded.indicators[0].corrections[0].before,
    reloaded.deletedRecords[0].record,
  ]) {
    assert.equal(i.unlinkedReportId, "r");
    assert.equal(i.reportId, null);
    assert.equal(i.confirmed, false);
  }
  assert.equal(reloaded.indicators[0].value, 3);
  assert.equal(reloaded.indicators[0].corrections[0].before.value, 1);
  restoreRecord(reloaded, "indicators", "gone");
  assert.equal(reloaded.indicators.find((i) => i.id === "gone").unlinkedReportId, "r");
});
