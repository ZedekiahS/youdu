// A reservation identifies the meal, without sharing its contents. Zero portions
// represent a deletion so that an older copy cannot reintroduce that meal.
export function batchReservations(batch, profiles, { owner = null, incoming, excludeMealId } = {}) {
  const byMeal = new Map(),
    legacy = new Map();
  function remember(entry) {
    const key = JSON.stringify([entry.member, entry.id]),
      old = byMeal.get(key);
    // For simultaneous conflicting edits, prefer deletion or the larger claim
    // consistently on both devices, so order cannot free a portion.
    if (
      !old ||
      entry.at > old.at ||
      (entry.at === old.at &&
        (entry.portions === 0 || (old.portions > 0 && entry.portions > old.portions)))
    )
      byMeal.set(key, entry);
  }
  function readCopy(copy) {
    if (!copy) return;
    const known = new Map();
    for (const entry of copy.syncPortions || []) {
      remember(entry);
      known.set(entry.member, (known.get(entry.member) || 0) + entry.portions);
    }
    // Older releases sent only totals. Keep an unexplained total as a floor
    // until identifiable meals account for it or the sender explicitly releases it.
    for (const [member, total] of Object.entries(copy.syncHeld || {}))
      legacy.set(member, total > (known.get(member) || 0) + 0.000001 ? total : 0);
  }
  for (const profile of profiles) {
    const copy = profile.batches?.find((b) => b.id === batch.id);
    if (copy && copy !== batch) readCopy(copy);
  }
  readCopy(batch);
  readCopy(incoming);
  for (const p of profiles) {
    for (const m of p.meals || [])
      if (m.batchId === batch.id)
        remember({
          member: p.profileId,
          id: m.id,
          portions: m.batchPortions,
          at: m.syncAt || m.updatedAt || m.createdAt || "",
        });
    for (const d of p.deletedRecords || [])
      if (d.kind === "meals" && d.record.batchId === batch.id)
        remember({ member: p.profileId, id: d.record.id, portions: 0, at: d.deletedAt || "" });
  }
  const totals = new Map(),
    syncPortions = [];
  for (const entry of byMeal.values()) {
    if (entry.member === owner) continue;
    syncPortions.push(entry);
    if (entry.id !== excludeMealId)
      totals.set(entry.member, (totals.get(entry.member) || 0) + entry.portions);
  }
  for (const [member, floor] of legacy)
    if (member !== owner) totals.set(member, Math.max(totals.get(member) || 0, floor));
  return {
    syncPortions,
    syncHeld: Object.fromEntries(
      [...totals].map(([id, amount]) => [id, Number(amount.toFixed(2))]),
    ),
  };
}
