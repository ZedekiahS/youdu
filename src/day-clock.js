export const localDate = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
export let TODAY = localDate();
const listeners = new Set();
export function refreshToday(now = new Date()) {
  const next = localDate(now);
  if (next !== TODAY) {
    TODAY = next;
    for (const fn of listeners) fn();
  }
  return TODAY;
}
// The meal someone is most likely recording at this hour; it only fills the form.
export function mealSlotNow(now = new Date()) {
  const hour = now.getHours();
  if (hour >= 5 && hour < 10) return "早餐";
  if (hour >= 10 && hour < 15) return "午餐";
  if (hour >= 17 && hour < 22) return "晚餐";
  return "加餐";
}
export const todaySnapshot = () => TODAY;
function watchClock(notify, untilNextTick) {
  let timer;
  const tick = () => {
    clearTimeout(timer);
    const now = new Date();
    notify(now);
    timer = setTimeout(tick, untilNextTick(now));
  };
  window.addEventListener("focus", tick);
  document.addEventListener("visibilitychange", tick);
  tick();
  return () => {
    clearTimeout(timer);
    window.removeEventListener("focus", tick);
    document.removeEventListener("visibilitychange", tick);
  };
}
export function subscribeToday(fn) {
  listeners.add(fn);
  const stop = watchClock(refreshToday, (now) => {
    const midnight = new Date(now);
    midnight.setHours(24, 0, 0, 0);
    return midnight - now + 25;
  });
  return () => {
    listeners.delete(fn);
    stop();
  };
}
export function subscribeMinute(fn) {
  return watchClock(fn, (now) => 60_000 - (now.getTime() % 60_000));
}
