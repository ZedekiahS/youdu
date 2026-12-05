import assert from "node:assert/strict";
import test from "node:test";
import { subscribeMinute } from "../src/day-clock.js";

test("an open reminder checks the minute boundary, resumes on focus and stops on unmount", (t) => {
  const start = new Date(2026, 11, 2, 18, 59, 55);
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: start.getTime() });
  globalThis.window = new EventTarget();
  globalThis.document = new EventTarget();
  t.after(() => {
    delete globalThis.window;
    delete globalThis.document;
  });

  const times = [];
  const stop = subscribeMinute((now) => times.push(now.toTimeString().slice(0, 5)));
  t.mock.timers.tick(5000);
  assert.deepEqual(times, ["18:59", "19:00"]);
  t.mock.timers.setTime(new Date(2026, 11, 2, 22, 0).getTime());
  window.dispatchEvent(new Event("focus"));
  assert.equal(times.at(-1), "22:00");
  stop();
  t.mock.timers.tick(60_000);
  assert.equal(times.length, 3);
});
