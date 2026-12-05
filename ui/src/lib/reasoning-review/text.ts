// Control UI module for the K6-26 sidebar reasoning-review progress text.
// Migrated from laolao-sidebar.js (section 0, lines 53-82): watchReview()
// polled `pinkie.reasoning.status` and turned the backend's review phase
// into a "<tier label> · <phase text>" string for the reasoning-progress
// event. This module keeps only the pure text/phase projections -- the
// tier label lookup, the REVIEW_TEXT phase-to-copy mapping, the terminal/
// idle/cancellable phase predicates, and the poll/dismiss delay choices --
// with no timers, no RPC calls, and no event dispatching. The caller
// (still the injection layer) owns gwRequest, setTimeout and
// emitReasoningProgress.

/** Known reasoning-review phases reported by `pinkie.reasoning.status`. */
export type ReviewPhase =
  | "reviewing"
  | "fixing"
  | "passed"
  | "fixed"
  | "unresolved"
  | "idle"
  | "skipped"
  | "unchecked"
  | "answering";

export interface ReviewStatus {
  issues?: number;
  requestId?: string;
}

const TIER_LABELS: Readonly<Record<string, string>> = {
  ultra: "Ultra",
  max: "Max",
  xhigh: "XHigh",
  adaptive: "Adaptive",
  boost: "加强档",
  full: "全开档",
  marathon: "长跑档",
};

/** The display label for a reasoning tier, falling back to "Max" for any unknown/missing tier. */
export function tierLabel(tier: unknown): string {
  return (typeof tier === "string" && TIER_LABELS[tier]) || "Max";
}

type ReviewTextFn = (status: ReviewStatus) => string;

const REVIEW_TEXT: Readonly<Partial<Record<ReviewPhase, ReviewTextFn>>> = {
  reviewing: () => "碧琪在核对交付",
  fixing: (status) => `发现 ${status.issues || 1} 处问题，正在修正`,
  passed: () => "交付核对通过",
  fixed: () => "已按核对结果修正",
  unresolved: (status) => `核对后仍有 ${status.issues || 1} 处问题，回复里已说明`,
};

/** The phase-specific copy for a review phase, or undefined when the phase has no mapped text (idle/skipped/unchecked/answering/unknown). */
export function reviewPhaseText(phase: unknown, status: ReviewStatus = {}): string | undefined {
  const fn = typeof phase === "string" ? REVIEW_TEXT[phase as ReviewPhase] : undefined;
  return fn ? fn(status) : undefined;
}

/** The full "<tier label> · <phase text>" string for the reasoning-progress event, or undefined when the phase has no mapped text. */
export function reviewStatusText(
  tier: unknown,
  phase: unknown,
  status: ReviewStatus = {},
): string | undefined {
  const text = reviewPhaseText(phase, status);
  return text === undefined ? undefined : `${tierLabel(tier)} · ${text}`;
}

const TERMINAL_PHASES: ReadonlySet<string> = new Set(["passed", "fixed", "unresolved"]);
const IDLE_PHASES: ReadonlySet<string> = new Set(["idle", "skipped", "unchecked"]);
const CANCELLABLE_PHASES: ReadonlySet<string> = new Set(["reviewing", "fixing"]);

/** Whether the phase is a terminal outcome (passed/fixed/unresolved) that should auto-dismiss. */
export function isTerminalReviewPhase(phase: unknown): boolean {
  return typeof phase === "string" && TERMINAL_PHASES.has(phase);
}

/** Whether the phase means no review is in progress yet (idle/skipped/unchecked). */
export function isIdleReviewPhase(phase: unknown): boolean {
  return typeof phase === "string" && IDLE_PHASES.has(phase);
}

/** Whether the user can cancel the in-progress review from this phase (reviewing/fixing). */
export function isCancellableReviewPhase(phase: unknown): boolean {
  return typeof phase === "string" && CANCELLABLE_PHASES.has(phase);
}

/** Milliseconds to keep a terminal phase's text visible before auto-dismissing: longer for "unresolved" so the user has time to read it. */
export function reviewDismissDelayMs(phase: unknown): number {
  return phase === "unresolved" ? 5000 : 2600;
}

/** Milliseconds to wait before the next status poll: slower while the model is still answering. */
export function reviewPollDelayMs(phase: unknown): number {
  return phase === "answering" ? 8000 : 4000;
}
