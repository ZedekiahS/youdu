// Browser storage can be cleared by the system (for example Safari after a
// period without visits), so personal profiles are reminded to keep a backup.
const DAY = 86400000;
const kinds = [
  "meals",
  "weights",
  "workouts",
  "measurements",
  "pendingMeals",
  "indicators",
  "customFoods",
];
export function backupDue(state, today, now = Date.now()) {
  if (state.demo) return false;
  if (state.lastBackupAt) return now - Date.parse(state.lastBackupAt) >= 14 * DAY;
  const dates = kinds.flatMap((k) => (state[k] || []).map((r) => r.date)).filter(Boolean);
  if (state.reports?.length) return true;
  if (!dates.length) return false;
  const first = dates.reduce((a, b) => (a < b ? a : b));
  return Date.parse(today) - Date.parse(first) >= 7 * DAY;
}
