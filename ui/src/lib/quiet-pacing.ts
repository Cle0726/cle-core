/**
 * K6-17 quiet-pacing: pure poll-delay tier from super-pinkie
 * `ui/injections/laolao-quiet.js` (160 lines).
 *
 * In Metre mode the injection slows short polls (<5s) to 5s after 5s of
 * inactivity, then to 30s after 60s, and restores the original cadence as soon
 * as the user interacts or a chat/agent event arrives. Only the delay
 * computation is pure; the global setInterval/clearInterval wrappers, event
 * listeners and WebSocket proxy stay with the injection.
 *
 * No DOM reads/writes, no CSS, no window globals.
 */

export const IDLE_AFTER_MS = 5_000;
export const IDLE_FLOOR_MS = 5_000;
export const SHORT_POLL_MAX_MS = 5_000;
export const DEEP_AFTER_MS = 60_000;
export const DEEP_FLOOR_MS = 30_000;

/** Mirrors the injection's `delay > SHORT` check (NaN passes as 0). */
export function shouldPaceInterval(delayMs: number): boolean {
  return !(Number(delayMs) > SHORT_POLL_MAX_MS);
}

/** Exact tier selection in `tick()`: never shortens a module's own cadence. */
export function quietPollDelayFor(quiet: boolean, inactiveMs: number, ownMs: number): number {
  if (!quiet) {
    return ownMs;
  }
  if (inactiveMs > DEEP_AFTER_MS) {
    return Math.max(ownMs, DEEP_FLOOR_MS);
  }
  if (inactiveMs > IDLE_AFTER_MS) {
    return Math.max(ownMs, IDLE_FLOOR_MS);
  }
  return ownMs;
}
