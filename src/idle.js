const MIN = 60_000;
export const IDLE_MS = 30 * MIN;
export const SILENT_MS = 5 * MIN; // no heartbeat for this long = we stopped observing
const OFFLINE_MS = 2 * MIN; // rides out a single failed poll
const DOWN_MS = 15 * MIN; // cold start takes about 5 minutes

// players is null when the A2S query failed: that means "unknown", never "empty".
export function step(prev, players, now) {
  const gap = now - (prev.seenAt ?? 0) > SILENT_MS;
  const s = { ...prev, players, seenAt: now };
  if (gap) Object.assign(s, { online: false, emptySince: null, failSince: null, idleSent: false, downSent: false });

  if (players === null) {
    s.emptySince = null;
    s.idleSent = false;
    s.failSince ??= now;
    if (now - s.failSince >= OFFLINE_MS) s.online = false;
    if (now - s.failSince >= DOWN_MS && !s.downSent) {
      s.downSent = true;
      return { state: s, event: "down" };
    }
    return { state: s };
  }

  s.failSince = null;
  s.downSent = false;
  const cameOnline = !s.online;
  s.online = true;
  if (players > 0) {
    s.emptySince = null;
    s.idleSent = false;
  } else {
    s.emptySince ??= now;
  }
  if (cameOnline) return { state: s, event: "ready" };
  if (s.emptySince !== null && now - s.emptySince >= IDLE_MS && !s.idleSent) {
    s.idleSent = true;
    return { state: s, event: "idle" };
  }
  return { state: s };
}
