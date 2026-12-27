// Wall-clock scheduling survives reloads; this function never writes completion records.
export function followPhase(run, now = Date.now()) {
  const elapsed = Math.max(
    0,
    Math.floor(((run.pausedAt ?? now) - run.startedAt - (run.pausedMs || 0)) / 1000),
  );
  if (elapsed < 5) return { kind: "ready", remaining: 5 - elapsed, index: 0 };
  const slot = run.work + run.rest,
    t = elapsed - 5,
    index = Math.floor(t / slot),
    offset = t % slot;
  if (index >= run.queue.length || (index === run.queue.length - 1 && offset >= run.work))
    return { kind: "done", remaining: 0, index: run.queue.length - 1 };
  return {
    kind: offset < run.work ? "work" : "rest",
    remaining: offset < run.work ? run.work - offset : slot - offset,
    index,
  };
}

// A backgrounded tab or a late frame can miss the exact end of the last set.
// Keep the time before the guided run and rests between sets, but no final rest.
function followEnd(run) {
  return (
    run.startedAt +
    (run.pausedMs || 0) +
    (5 + run.queue.length * run.work + (run.queue.length - 1) * run.rest) * 1000
  );
}
// Session elapsed time includes rests but excludes explicit/automatic pauses.
export function sessionElapsed(session, now = Date.now()) {
  const until = session.pausedAt ?? now;
  const end = session.follow ? Math.min(until, followEnd(session.follow)) : until;
  return Math.max(0, end - session.startedAt - (session.pausedMs || 0));
}
export function pauseSession(session, now = Date.now()) {
  if (!session) return;
  session.pausedAt ??= now;
  if (session.follow) {
    session.pausedAt = Math.min(session.pausedAt, followEnd(session.follow));
    session.follow.pausedAt = session.pausedAt;
  }
}
export function resumeSession(session, now = Date.now()) {
  if (!session) return;
  if (session.follow && followPhase(session.follow, now).kind === "done") {
    pauseSession(session, now);
    delete session.follow;
  }
  if (session.pausedAt != null) {
    session.pausedMs = (session.pausedMs || 0) + now - session.pausedAt;
    delete session.pausedAt;
  }
  if (session.follow?.pausedAt != null) {
    session.follow.pausedMs = (session.follow.pausedMs || 0) + now - session.follow.pausedAt;
    delete session.follow.pausedAt;
  }
}

// Remaining rest uses the same elapsed-time axis as training, so pauses need no second clock.
export function restSeconds(session, now = Date.now()) {
  return session?.manualRest
    ? Math.max(
        0,
        Math.ceil((session.manualRest.untilElapsed - sessionElapsed(session, now)) / 1000),
      )
    : 0;
}
