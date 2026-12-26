// Older servings were rounded to 0.001 g before saving. Repair only lost
// quantities, and only when the whole row matches that exact frozen batch.
export function recoverRoundedPortions(state) {
  if (!state.batches.length) return;
  const batches = new Map(state.batches.map((b) => [b.id, b]));
  const combos = new Map(state.combos.map((c) => [c.originMealId, c]));
  function recover(items, { batchId, batchPortions }) {
    if (!batchId || !Array.isArray(items) || !items.some((i) => i?.grams === 0)) return;
    const batch = batches.get(batchId);
    if (
      !batch ||
      !Number.isFinite(batch.servings) ||
      !Number.isFinite(batchPortions) ||
      batchPortions <= 0 ||
      batchPortions > batch.servings ||
      !Array.isArray(batch.items) ||
      batch.items.length !== items.length
    )
      return;
    const grams = batch.items.map((i) => (i?.grams * batchPortions) / batch.servings);
    for (const [index, item] of items.entries()) {
      const source = batch.items[index];
      if (
        !source ||
        !item ||
        item.foodId !== source.foodId ||
        item.snapshot?.id !== source.foodId ||
        item.snapshot?.revision !== source.snapshot?.revision ||
        !(grams[index] > 0) ||
        item.grams !== Number(grams[index].toFixed(3))
      )
        return;
    }
    for (const [index, item] of items.entries()) if (item.grams === 0) item.grams = grams[index];
  }
  function visit(meal) {
    if (!meal) return;
    const combo = combos.get(meal.id);
    recover(meal.items, meal);
    if (combo) recover(combo.items, meal);
    if (!Array.isArray(meal.corrections)) return;
    for (const c of meal.corrections) {
      if (!c?.before) continue;
      recover(c.before.items, c.before);
      if (combo) recover(combo.items, c.before);
    }
  }
  for (const meal of state.meals) visit(meal);
  for (const d of state.deletedRecords) if (d?.kind === "meals") visit(d.record);
}

// Weighed batches can use fractions far smaller than 0.01 serving. Only remove
// floating-point noise when totalling reservations, never round a meal's share.
export const portionTotal = (batch, value) => Number(value.toFixed(batch.cookedGrams ? 12 : 2));
export const portionTolerance = (batch) => (batch.cookedGrams ? 1e-10 : 1e-6);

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
      legacy.set(member, total > (known.get(member) || 0) + portionTolerance(batch) ? total : 0);
  }
  for (const profile of profiles) {
    const copy = profile.batches?.find((b) => b.id === batch.id);
    if (copy && copy !== batch) readCopy(copy);
  }
  readCopy(batch);
  readCopy(incoming);
  // Imported meals and non-intake uses have separate ID spaces.
  const usageId = (kind, id) => (kind === "batchAdjustments" ? "adjustment/" + id : id);
  for (const p of profiles) {
    for (const kind of ["meals", "batchAdjustments"])
      for (const m of p[kind] || [])
        if (m.batchId === batch.id)
          remember({
            member: p.profileId,
            id: usageId(kind, m.id),
            portions: m.batchPortions,
            at: m.syncAt || m.updatedAt || m.createdAt || "",
          });
    for (const d of p.deletedRecords || [])
      if ((d.kind === "meals" || d.kind === "batchAdjustments") && d.record.batchId === batch.id)
        remember({
          member: p.profileId,
          id: usageId(d.kind, d.record.id),
          portions: 0,
          at: d.deletedAt || "",
        });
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
      [...totals].map(([id, amount]) => [id, portionTotal(batch, amount)]),
    ),
  };
}
