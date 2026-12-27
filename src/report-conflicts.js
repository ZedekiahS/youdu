import { nextChangeTime, stampOf } from "./recovered-records.js";

// Deferral must keep the two distinct sets of originals together with their
// own readings, undo history and permanent deletions on both sides.
export function withReports(target, source) {
  const combine = (field, kinds) => [
    ...(target[field] || []).filter((t) => !kinds.includes(t.kind)),
    ...(source[field] || []).filter((t) => kinds.includes(t.kind)),
  ];
  return {
    ...target,
    reports: source.reports,
    indicators: source.indicators,
    deletedRecords: combine("deletedRecords", ["indicators"]),
    syncTombstones: combine("syncTombstones", ["reports", "indicators"]),
  };
}

function conflicts(available, removed) {
  const reports = new Map(removed.reports.map((r) => [r.id, r]));
  const tombs = new Map((removed.syncTombstones || []).map((t) => [t.kind + ":" + t.id, t]));
  const readings = [
    ...available.indicators.map((row) => ({ row, at: stampOf(row) })),
    ...available.deletedRecords
      .filter((d) => d.kind === "indicators")
      .map((d) => ({ row: d.record, at: d.deletedAt || stampOf(d.record), deleted: d })),
  ];
  const result = [];
  for (const report of available.reports) {
    const tomb = tombs.get("reports:" + report.id);
    if (reports.has(report.id) || !tomb || stampOf(report) > tomb.at) continue;
    const changed = readings.filter(({ row, at }) => {
      if (
        row.reportId !== report.id &&
        !row.corrections?.some((c) => c.before.reportId === report.id)
      )
        return false;
      const gone = tombs.get("indicators:" + row.id);
      // A deletion already included the reading at that version. A different
      // revision may predate the deletion on a device with a slower clock.
      if (gone)
        return gone.from != null
          ? at !== gone.from
          : at > gone.at || available.syncEdits?.["indicators:" + row.id]?.at === at;
      if (row.reportId !== report.id) {
        const moved = removed.indicators.find((i) => i.id === row.id);
        return !moved || at >= stampOf(moved);
      }
      return true;
    });
    if (changed.length) result.push({ report, tomb, changed, tombs });
  }
  return result;
}

export function reviewReports(local, remote, choices, now) {
  const groups = [...conflicts(local, remote), ...conflicts(remote, local)];
  if (!groups.length) return false;
  const key = JSON.stringify([
    "reports",
    groups.map(({ report, tomb, changed }) => [
      report.id,
      stampOf(report),
      tomb.at,
      changed.map(({ row, at, deleted }) => [row.id, at, row.value, !!deleted]),
    ]),
  ]);
  const choice = choices.get(key);
  if (choice === "later") {
    Object.assign(remote, withReports(remote, local));
    return true;
  }
  if (choice !== "keep") {
    const error = Error("一端永久删除了报告，另一端有新的指标变动，请核对。");
    error.recordConflicts = [
      {
        key,
        kind: "reports",
        title: groups
          .map(
            ({ report, changed }) =>
              report.name +
              " · " +
              changed
                .map(
                  ({ row, deleted }) =>
                    row.name +
                    " " +
                    row.comparator +
                    row.value +
                    " " +
                    row.unit +
                    (deleted ? "（已删除，可恢复）" : ""),
                )
                .join("、"),
          )
          .join("；"),
        options: [
          { value: "keep", label: "保留列出的报告，重新同步原件和指标到两端" },
          { value: "later", label: "暂不合并报告与指标，各自保留，只同步其他记录" },
        ],
      },
    ];
    throw error;
  }
  for (const { report, tomb, changed, tombs } of groups) {
    report.syncAt = nextChangeTime(now, stampOf(report), tomb.at);
    for (const { row, at, deleted } of changed) {
      const gone = tombs.get("indicators:" + row.id);
      if (!gone) continue;
      const stamp = nextChangeTime(now, at, gone.at);
      if (deleted) deleted.deletedAt = stamp;
      else row.syncAt = stamp;
    }
  }
  return false;
}
