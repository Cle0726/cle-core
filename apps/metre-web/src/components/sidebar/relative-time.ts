// Pure projection: a session's `updatedAt` epoch-ms timestamp -> the short
// relative label shown at the right edge of a sidebar row ("刚刚" / "N 分钟前"
// / "HH:MM" for anything an hour or more old, including yesterday or
// earlier -- this is a glanceable sidebar label, not a full date/time
// stamp). No DOM, no gateway access, no third-party brand names.

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const MAX_DATE_MS = 8.64e15;

function pad2(value: number): string {
  return value < 10 ? `0${value}` : `${value}`;
}

/**
 * Formats `updatedAt` (epoch ms) relative to `nowMs` (epoch ms, pass
 * `Date.now()` in production; tests pin it for determinism):
 *  - under 60s: "刚刚"
 *  - under 60min: "N 分钟前"
 *  - 60min or more (including a different day): local "HH:MM"
 *
 * Returns "" for a missing/invalid timestamp so callers can omit the
 * element entirely rather than rendering a garbled label.
 */
export function formatSidebarTimestamp(updatedAt: number | null | undefined, nowMs: number): string {
  if (
    typeof updatedAt !== "number" ||
    !Number.isFinite(updatedAt) ||
    Math.abs(updatedAt) > MAX_DATE_MS ||
    !Number.isFinite(nowMs) ||
    Math.abs(nowMs) > MAX_DATE_MS
  ) {
    return "";
  }
  const deltaMs = nowMs - updatedAt;
  if (deltaMs < 0) {
    // Clock skew / future timestamp: treat as "just now" rather than
    // showing a negative duration.
    return "刚刚";
  }
  if (deltaMs < MINUTE_MS) {
    return "刚刚";
  }
  if (deltaMs < HOUR_MS) {
    return `${Math.floor(deltaMs / MINUTE_MS)} 分钟前`;
  }
  const date = new Date(updatedAt);
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}
