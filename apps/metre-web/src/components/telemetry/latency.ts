// New-generation Metre runtime latency capsule: pure rolling first-token /
// total-turn duration stats.
//
// Standalone from the legacy Control UI (no shared runtime; see
// `vite.config.ts`). Sample extraction deliberately allow-lists only the
// numeric timing fields it needs from a raw event payload -- it never
// copies the payload through, so no credential or free-text field can
// leak into telemetry state even if the upstream event carries one.

export interface LatencySample {
  /** Milliseconds from turn start to the first streamed token, if known. */
  readonly firstTokenMs: number | null;
  /** Milliseconds from turn start to turn completion. */
  readonly totalMs: number;
}

function positiveFiniteOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

function validFirstToken(value: number | null, totalMs: number): number | null {
  return value !== null && value >= 0 && value <= totalMs ? value : null;
}

/**
 * Builds a {@link LatencySample} from a raw turn-completion event, reading
 * only `startedAt`/`firstTokenAt`/`completedAt` millisecond timestamps (or a
 * pre-computed `firstTokenMs`/`totalMs` pair) and discarding every other
 * field on the payload. Returns `null` when a valid total duration cannot
 * be derived -- never fabricates a zero.
 */
export function latencySampleFromEvent(event: Record<string, unknown>): LatencySample | null {
  const explicitTotal = positiveFiniteOrNull(event.totalMs);
  const startedAt = positiveFiniteOrNull(event.startedAt);
  const completedAt = positiveFiniteOrNull(event.completedAt);
  const totalMs = explicitTotal ?? (startedAt != null && completedAt != null && completedAt >= startedAt
    ? completedAt - startedAt
    : null);
  if (totalMs == null) {
    return null;
  }
  const explicitFirstToken = positiveFiniteOrNull(event.firstTokenMs);
  const firstTokenAt = positiveFiniteOrNull(event.firstTokenAt);
  const firstTokenMs = explicitFirstToken ?? (startedAt != null && firstTokenAt != null && firstTokenAt >= startedAt
    ? firstTokenAt - startedAt
    : null);
  return { firstTokenMs: validFirstToken(firstTokenMs, totalMs), totalMs };
}

/**
 * Appends a sample to a rolling window, evicting the oldest entries once
 * `maxSize` is exceeded. Pure: returns a new array, leaves `window` intact.
 */
export function pushLatencySample(
  window: readonly LatencySample[],
  sample: LatencySample,
  maxSize: number,
): LatencySample[] {
  const next = [...window, sample];
  return next.length > maxSize ? next.slice(next.length - maxSize) : next;
}

export interface LatencySummary {
  readonly sampleCount: number;
  /** Mean of the samples that reported a first-token time; `null` if none did. */
  readonly avgFirstTokenMs: number | null;
  readonly avgTotalMs: number | null;
  /** 95th-percentile total turn duration; `null` on an empty window. */
  readonly p95TotalMs: number | null;
}

function mean(values: readonly number[]): number | null {
  if (values.length === 0) {
    return null;
  }
  return values.reduce((sum, v) => sum + v, 0) / values.length;
}

function percentile(values: readonly number[], p: number): number | null {
  if (values.length === 0) {
    return null;
  }
  const sorted = values.toSorted((a, b) => a - b);
  const rank = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, rank)] ?? null;
}

/** Summarizes a rolling window of latency samples for display. */
export function summarizeLatency(window: readonly LatencySample[]): LatencySummary {
  const firstTokenValues = window
    .map((s) => validFirstToken(s.firstTokenMs, s.totalMs))
    .filter((v): v is number => v != null);
  const totalValues = window.map((s) => s.totalMs);
  return {
    sampleCount: window.length,
    avgFirstTokenMs: mean(firstTokenValues),
    avgTotalMs: mean(totalValues),
    p95TotalMs: percentile(totalValues, 95),
  };
}

/** Formats a millisecond duration for display: sub-second as "Nms", else "N.Fs". */
export function formatLatencyMs(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms) || ms < 0) {
    return "\u2014";
  }
  if (ms < 1000) {
    return `${Math.round(ms)}ms`;
  }
  return `${(ms / 1000).toFixed(1).replace(/\.0$/, "")}s`;
}
