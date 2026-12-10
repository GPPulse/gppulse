// Send ramp. Mailbox providers judge a new sending domain on how steadily its volume grows: a
// jump from a few dozen readers to a few thousand in one morning is what a spammer's first day
// looks like, and it lands the whole send in junk. So one issue may go to at most GROWTH times
// the largest send of the last two weeks, with a floor so a small list is never held back.
// Readers are served longest-subscribed first; anyone over the line gets the next issue, by
// which time the line has moved up.

export const RAMP_GROWTH = 1.5;

/** How many readers the next issue may go to. */
export function rampCap(recentMax: number, floor = 200, growth = RAMP_GROWTH): number {
  const base = Number.isFinite(recentMax) && recentMax > 0 ? Math.ceil(recentMax * growth) : 0;
  return Math.max(Math.floor(floor) || 1, base);
}

/** Splits the list at the cap. `list` must already be ordered longest-subscribed first. */
export function applyRamp<T>(list: T[], cap: number): { send: T[]; deferred: T[] } {
  return cap >= list.length ? { send: list, deferred: [] } : { send: list.slice(0, cap), deferred: list.slice(cap) };
}
