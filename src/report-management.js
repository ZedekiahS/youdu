export function profileFor(state, id) {
  const p = state.profileId === id ? state : state.otherProfiles?.[id];
  if (!p) throw Error("档案已不存在");
  return p;
}
// Match exact names and units only. Inequalities stay as printed on the report.
export function indicatorSeries(indicators) {
  const groups = new Map();
  for (const row of indicators) {
    if (row.unlinkedReportId) continue;
    const name = row.name.trim(),
      unit = row.unit.trim(),
      key = JSON.stringify([name, unit]);
    if (!groups.has(key)) groups.set(key, { name, unit, key, rows: [] });
    groups.get(key).rows.push(row);
  }
  return [...groups.values()]
    .filter(({ rows }) => new Set(rows.map((row) => row.reportId)).size >= 2)
    .map((group) => ({ ...group, rows: group.rows.sort((a, b) => b.date.localeCompare(a.date)) }));
}
// Old copies can have readings whose report metadata is already gone. Preserve
// the evidence, including undo history, without guessing a replacement file.
export function recoverMissingReports(profile) {
  const ids = new Set(profile.reports.map((r) => r.id));
  for (const row of [
    ...profile.indicators,
    ...profile.deletedRecords.filter((d) => d.kind === "indicators").map((d) => d.record),
  ]) {
    for (const value of [row, ...(row.corrections || []).map((c) => c.before)]) {
      if (typeof value?.reportId !== "string" || !value.reportId.trim() || ids.has(value.reportId))
        continue;
      value.unlinkedReportId = value.reportId;
      value.reportId = null;
      value.confirmed = false;
    }
  }
}
export function stageReportDeletion(state, ownerId, id) {
  const p = profileFor(state, ownerId),
    report = p.reports.find((r) => r.id === id);
  if (!report) return;
  const profiles = [state, ...Object.values(state.otherProfiles || {})];
  if (profiles.some((x) => x.profileId !== ownerId && x.reports.some((r) => r.id === id)))
    throw Error("其他档案仍引用该原件，请先核对，未删除");
  p.reportDeletions ||= [];
  if (!p.reportDeletions.some((r) => r.id === id))
    p.reportDeletions.push({ id, name: report.name });
  p.reports = p.reports.filter((r) => r.id !== id);
  p.indicators = (p.indicators || []).filter((r) => r.reportId !== id);
  p.deletedRecords = (p.deletedRecords || []).filter(
    (d) => !(d.kind === "indicators" && d.record.reportId === id),
  );
  for (const r of [
    ...p.indicators,
    ...p.deletedRecords.filter((d) => d.kind === "indicators").map((d) => d.record),
  ])
    if (r.corrections) r.corrections = r.corrections.filter((c) => c.before.reportId !== id);
}
export function finishReportDeletion(state, ownerId, id) {
  const p = profileFor(state, ownerId);
  p.reportDeletions = (p.reportDeletions || []).filter((r) => r.id !== id);
}
