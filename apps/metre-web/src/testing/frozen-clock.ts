// Deterministic clock contract for metre-web's K8-3 §5.2/§5.3 acceptance
// screenshots (K8-3-FRONTEND-DESIGN.md). Every scenario fixture in
// `./scenarios.ts`, and the capture harness that will consume them, must
// derive every rendered timestamp from this single frozen instant — never
// from `Date.now()` — so a same-machine `repeat=3` capture run produces
// 0 px of drift.
//
// Pure module: no DOM, no gateway access, no third-party brand names.

/**
 * The single instant every scenario fixture and the capture harness must
 * treat as "now". Pinned to a fixed UTC moment so every derived display
 * string stays stable across machines, locales, and repeat runs.
 */
export const FROZEN_TIME_MS = 1767323045000; // 2026-01-02T03:04:05.000Z

/** A read-only clock a fixture or a consumer can inject instead of calling `Date.now()` directly. */
export interface FrozenClock {
  now(): number;
}

/**
 * Creates a clock pinned to {@link FROZEN_TIME_MS} by default, or to an
 * explicit override for a test that needs a different fixed instant.
 */
export function createFrozenClock(atMs: number = FROZEN_TIME_MS): FrozenClock {
  return {
    now: () => atMs,
  };
}

/**
 * Offsets {@link FROZEN_TIME_MS} by a whole number of minutes. Lets a
 * fixture express "this message came 3 minutes after that one" while
 * staying fully deterministic (no wall-clock reads).
 */
export function frozenTimeOffsetMs(minutes: number): number {
  return FROZEN_TIME_MS + minutes * 60_000;
}

/**
 * Formats a millisecond timestamp as a deterministic 24h `HH:MM` wall-clock
 * label in UTC. Avoids `Intl`/host-locale/timezone drift between capture
 * machines (Windows CI, Linux CI, local dev).
 */
export function formatFrozenClockLabel(ms: number): string {
  const date = new Date(ms);
  const hh = String(date.getUTCHours()).padStart(2, "0");
  const mm = String(date.getUTCMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}
