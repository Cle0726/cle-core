// Pure state machine: deep-thinking phase collapse block (K8-3).
//
// Projects one event-turn's reasoning/thinking stream into a view model
// with a three-state status (thinking / done / aborted), a Chinese elapsed-
// duration label, a char-truncated summary, and an expand/collapse decision
// that defaults to streaming-open and auto-collapses once the phase settles
// -- unless the caller has pinned the block open or set a manual override.
// No DOM, no gateway access, no third-party brand names, zero dependency on
// `ui/src/**` or sibling PR territory (`../thread/`, `../tool-cards/`,
// `../../state/`, `../approval/`, `metre-app.ts`, legacy Control UI).
//
// Design contract: a thinking block starts expanded while streaming (the
// reasoning text is the point of showing it live), then folds itself away
// once the phase is done or aborted so it doesn't clutter the finished
// turn -- a user can pin it open to keep reading, and a manual toggle
// always wins over both the status default and the pin. An empty block is
// hidden entirely once settled (nothing useful to show), but a still-
// streaming block with no text yet stays visible (it's about to have some).

/** The three phases a thinking/reasoning block can be in. */
export type ThinkingStatus = "thinking" | "done" | "aborted";

const STATUS_LABEL: Readonly<Record<ThinkingStatus, string>> = Object.freeze({
  thinking: "正在思考",
  done: "已完成",
  aborted: "已中止",
});

/** Human-readable label for a thinking block status. */
export function describeThinkingStatus(status: ThinkingStatus): string {
  return STATUS_LABEL[status] ?? "未知";
}

const STATUS_FROM_RAW: Readonly<Record<string, ThinkingStatus>> = Object.freeze({
  thinking: "thinking",
  in_progress: "thinking",
  streaming: "thinking",
  pending: "thinking",
  started: "thinking",
  done: "done",
  success: "done",
  completed: "done",
  complete: "done",
  ok: "done",
  aborted: "aborted",
  stopped: "aborted",
  interrupted: "aborted",
  cancelled: "aborted",
  canceled: "aborted",
});

/**
 * Classifies a raw status string into the three-way thinking status.
 * Defaults to `thinking` -- an unrecognized or absent status is presumed
 * still streaming rather than silently marked done.
 */
export function classifyThinkingStatus(rawStatus: unknown): ThinkingStatus {
  if (typeof rawStatus !== "string") {
    return "thinking";
  }
  return STATUS_FROM_RAW[rawStatus.toLowerCase()] ?? "thinking";
}

/**
 * Formats an elapsed duration in milliseconds as a short Chinese label.
 * Sub-minute durations render as seconds only; minute-plus durations
 * render as minutes plus a trailing seconds remainder when non-zero.
 * Invalid input (NaN, negative, infinite) returns an empty string rather
 * than a misleading duration.
 */
export function formatThinkingDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) {
    return "";
  }
  const totalSeconds = Math.floor(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes <= 0) {
    return `${seconds} 秒`;
  }
  return seconds > 0 ? `${minutes} 分 ${seconds} 秒` : `${minutes} 分`;
}

/** Maximum characters of thinking-summary text kept for display. */
export const SUMMARY_MAX_CHARS = 4_000;

export interface TruncatedSummary {
  readonly text: string;
  readonly truncated: boolean;
  readonly originalChars: number;
}

/**
 * Clamps raw thinking-summary text to `SUMMARY_MAX_CHARS` characters (the
 * head is kept -- matching this codebase's existing head-truncation
 * convention for streamed text, e.g. `tool-cards/tool-card-state.ts`'s
 * `truncateCardOutput`). Never throws; a non-string input clamps to an
 * empty, non-truncated result.
 */
export function truncateThinkingSummary(raw: unknown): TruncatedSummary {
  if (typeof raw !== "string" || raw.length === 0) {
    return { text: "", truncated: false, originalChars: 0 };
  }
  const originalChars = raw.length;
  if (raw.length <= SUMMARY_MAX_CHARS) {
    return { text: raw, truncated: false, originalChars };
  }
  // A supplementary character starting in the last slot needs two UTF-16 units.
  const end = (raw.codePointAt(SUMMARY_MAX_CHARS - 1) ?? 0) > 0xffff
    ? SUMMARY_MAX_CHARS - 1
    : SUMMARY_MAX_CHARS;
  return { text: raw.slice(0, end), truncated: true, originalChars };
}

/** True when a thinking block's summary text is empty or whitespace-only. */
export function isThinkingBlockEmpty(text: string): boolean {
  return text.trim().length === 0;
}

/**
 * Decides whether a thinking block should render expanded.
 *
 * A manual override (the user has explicitly toggled the block) always
 * wins. Absent that, a pinned block always stays expanded. Absent that,
 * the status decides: expanded while `thinking` (live reasoning is the
 * point), collapsed once `done` or `aborted` (auto-fold so it doesn't
 * clutter the finished turn).
 */
export function computeThinkingExpanded(
  status: ThinkingStatus,
  pinned: boolean,
  manualOverride: boolean | null,
): boolean {
  if (manualOverride !== null) {
    return manualOverride;
  }
  if (pinned) {
    return true;
  }
  return status === "thinking";
}

export interface ThinkingBlockView {
  readonly id: string;
  readonly status: ThinkingStatus;
  readonly statusLabel: string;
  readonly summary: TruncatedSummary;
  /** Chinese elapsed-duration label, or "" when no duration was supplied. */
  readonly durationLabel: string;
  readonly expanded: boolean;
  readonly pinned: boolean;
  /** True once the block has settled (done/aborted) with no summary text to show. */
  readonly hidden: boolean;
  /** Static (non-animated) indicator requested by the reduced-motion setting. */
  readonly reducedMotionStatic: boolean;
}

export interface ThinkingBlockOptions {
  /** User has pinned this block open; overridden by a manual toggle. */
  readonly pinned?: boolean;
  /** User has explicitly toggled expand/collapse for this block; wins over status and pin. */
  readonly manualOverride?: boolean | null;
  /** Render a static indicator instead of an animated one. */
  readonly reducedMotion?: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function readString(payload: unknown, key: string): string | null {
  if (!isRecord(payload)) {
    return null;
  }
  const value = payload[key];
  return typeof value === "string" ? value : null;
}

function readFiniteNumber(payload: unknown, key: string): number | null {
  if (!isRecord(payload)) {
    return null;
  }
  const value = payload[key];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/**
 * Builds a thinking block's view model from one event's payload. Never
 * throws: every field is read defensively, matching this area's
 * forward-compatibility rule (the backend payload contract for
 * thinking/reasoning events is not yet pinned down by the gateway
 * contract).
 */
export function buildThinkingBlockView(
  id: string,
  payload: unknown,
  options: ThinkingBlockOptions,
): ThinkingBlockView {
  const rawStatus = readString(payload, "status") ?? readString(payload, "state");
  const status = classifyThinkingStatus(rawStatus);
  const rawText = readString(payload, "text") ?? readString(payload, "summary") ?? "";
  const summary = truncateThinkingSummary(rawText);
  const elapsedMs = readFiniteNumber(payload, "elapsedMs") ?? readFiniteNumber(payload, "durationMs");
  const durationLabel = elapsedMs === null ? "" : formatThinkingDuration(elapsedMs);
  const pinned = options.pinned === true;
  const manualOverride = options.manualOverride ?? null;
  const expanded = computeThinkingExpanded(status, pinned, manualOverride);
  const hidden = status !== "thinking" && isThinkingBlockEmpty(summary.text);
  return {
    id,
    status,
    statusLabel: describeThinkingStatus(status),
    summary,
    durationLabel,
    expanded,
    pinned,
    hidden,
    // Once a block has settled (done/aborted) its indicator dot should stop
    // pulsing regardless of the OS-level reduced-motion flag -- a finished
    // block has nothing live to indicate, so an endless CSS animation on it
    // is just wasted cycles/attention, not an a11y-only concern.
    reducedMotionStatic: options.reducedMotion === true || status !== "thinking",
  };
}
