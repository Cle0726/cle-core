// Control UI module for the K6-26 sidebar connection-status helpers.
// Migrated from laolao-sidebar.js (lines 1924-1926, 2015): the
// online/slow/offline classification inside connectionState(), and the
// per-state display label lookup inside ensureConnectionStatus() (the
// `metre` variant of the "online" label differs from the default UI's).
// This module keeps only the pure state/label resolution -- no DOM
// (`dot.classList`, `status.dataset`, `aria-label`), no
// `window.__laolaoUsage` access, and no menu/detail-row construction.
// Callers read the online flag and latency themselves and pass them in.

export type ConnectionState = "online" | "slow" | "offline";

/**
 * The connection state derived from whether the socket is connected and
 * the most recent round-trip latency (ms). Mirrors connectionState():
 * disconnected is always "offline" regardless of latency; connected with
 * a finite latency over 800ms is "slow"; everything else connected is
 * "online" (including a missing/non-finite latency).
 */
export function connectionState(connected: boolean, latency: unknown): ConnectionState {
  if (!connected) {
    return "offline";
  }
  return Number.isFinite(latency) && (latency as number) > 800 ? "slow" : "online";
}

/**
 * The display label for a connection state. `metre` selects the
 * metre-mode variant of the "online" label ("在线" vs. the default
 * UI's "碧琪在线"); slow/offline have a single label regardless of
 * mode. Mirrors the inline `{online:...,slow:'连接较慢',offline:'连接断开'}[state]`
 * lookup in ensureConnectionStatus().
 */
export function connectionStateLabel(state: ConnectionState, metre: boolean): string {
  const labels: Record<ConnectionState, string> = {
    online: metre ? "在线" : "碧琪在线",
    slow: "连接较慢",
    offline: "连接断开",
  };
  return labels[state];
}
