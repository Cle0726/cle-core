// Pure projection: thread-event envelopes -> timeline turn-items.
//
// K8-3 PR-2 first slice. No DOM access, no gateway access, no third-party
// brand names, zero dependency on `ui/src/**`. Consumes the envelope shape
// already validated by transport/rpc-types.ts (ThreadStreamClient hands us
// its retained, sequence-ordered window) and classifies two structurally
// special kinds -- `session_replaced` and `continuation_wake` -- into their
// own turn-item types. Every other kind passes through opaque, unmodified,
// so an unrecognized kind is retained but never misinterpreted (same forward-
// compatibility rule as thread-stream-client and the legacy thread-events
// client).

import type { ThreadEventEnvelope } from "../transport/rpc-types.js";
import { isThreadEventEnvelope } from "../transport/rpc-types.js";
import {
  mergeAssistantDeltaEnvelopes,
  projectBackgroundWork,
  projectThreadLifecycle,
  projectThreadLineage,
  type BackgroundWorkProjectionItem,
  type SubagentLineageItem,
  type ThreadLifecycleProjection,
} from "./thread-projections.js";

export interface SessionReplacedCopy {
  readonly label: string;
  readonly text: string;
}

const SESSION_REPLACED_COPY: Readonly<Record<string, SessionReplacedCopy>> = Object.freeze({
  compaction: Object.freeze({ label: "压缩换记录", text: "上下文已压缩，已切换到新记录" }),
  midnight_rollover: Object.freeze({
    label: "跨天换记录",
    text: "跨过午夜节点，已自动切换到新记录",
  }),
  new_session: Object.freeze({ label: "新会话记录", text: "已开启新会话，切换到新记录" }),
});

const DEFAULT_SESSION_REPLACED_COPY: SessionReplacedCopy = Object.freeze({
  label: "记录已切换",
  text: "会话记录已切换，已自动同步最新内容",
});

/** Formats the user-facing copy for a session_replaced banner. Always brand-free. */
export function formatSessionReplaced(reason: string): SessionReplacedCopy {
  return SESSION_REPLACED_COPY[reason] ?? DEFAULT_SESSION_REPLACED_COPY;
}

export interface SessionReplacedBannerItem extends SessionReplacedCopy {
  readonly type: "session_replaced";
  readonly id: string;
  readonly sequence: number;
  readonly threadId: string;
  readonly reason: string;
  readonly previousSessionKey: string | null;
  readonly newSessionKey: string | null;
}

export interface ContinuationWakeHintItem {
  readonly type: "continuation_wake";
  readonly id: string;
  readonly sequence: number;
  readonly threadId: string;
  readonly jobId: string | null;
  readonly detail: unknown;
}

export interface EventTurnItem {
  readonly type: "event";
  readonly id: string;
  readonly sequence: number;
  readonly threadId: string;
  readonly kind: string;
  readonly envelope: ThreadEventEnvelope;
  /** Fold key for subagent.* events (explicit child key, else payload id); NOT a navigation target. */
  readonly foldKey?: string;
}

export type ThreadTurnItem = SessionReplacedBannerItem | ContinuationWakeHintItem | EventTurnItem;

function readStringField(payload: unknown, key: string): string | null {
  if (typeof payload !== "object" || payload === null) {
    return null;
  }
  const value = (payload as Record<string, unknown>)[key];
  return typeof value === "string" && value.length > 0 ? value : null;
}

function toSessionReplacedBanner(envelope: ThreadEventEnvelope): SessionReplacedBannerItem {
  const reason =
    (typeof envelope.reason === "string" && envelope.reason.length > 0 ? envelope.reason : null) ??
    readStringField(envelope.payload, "reason") ??
    "unknown";
  const copy = formatSessionReplaced(reason);
  return {
    type: "session_replaced",
    id: `sr-${envelope.sequence}`,
    sequence: envelope.sequence,
    threadId: envelope.threadId,
    reason,
    previousSessionKey: readStringField(envelope.payload, "previousSessionKey"),
    newSessionKey: readStringField(envelope.payload, "newSessionKey"),
    ...copy,
  };
}

function toContinuationWakeHint(envelope: ThreadEventEnvelope): ContinuationWakeHintItem {
  return {
    type: "continuation_wake",
    id: `cw-${envelope.sequence}`,
    sequence: envelope.sequence,
    threadId: envelope.threadId,
    jobId: readStringField(envelope.payload, "jobId"),
    detail:
      typeof envelope.payload === "object" && envelope.payload !== null
        ? (envelope.payload as Record<string, unknown>).detail
        : undefined,
  };
}

const SUBAGENT_KINDS: ReadonlySet<string> = new Set([
  "subagent.updated",
  "subagent.started",
  "subagent.completed",
  "subagent.failed",
  "subagent_spawn",
  "subagent_report",
]);

function explicitChildThreadId(envelope: ThreadEventEnvelope): string | null {
  return (
    readStringField(envelope.payload, "childThreadId") ??
    readStringField(envelope.payload, "childSessionKey")
  );
}

function toEventTurnItem(envelope: ThreadEventEnvelope): EventTurnItem {
  const foldKey = SUBAGENT_KINDS.has(envelope.kind)
    ? explicitChildThreadId(envelope) ?? readStringField(envelope.payload, "id")
    : null;
  return {
    type: "event",
    id: `ev-${envelope.sequence}`,
    sequence: envelope.sequence,
    threadId: envelope.threadId,
    kind: envelope.kind,
    envelope,
    ...(foldKey ? { foldKey } : {}),
  };
}

function mergeSubagentItem(prev: EventTurnItem, next: EventTurnItem): EventTurnItem {
  const a = prev.envelope.payload;
  const b = next.envelope.payload;
  if (typeof a !== "object" || a === null || typeof b !== "object" || b === null) {
    return next;
  }
  return {
    ...next,
    envelope: {
      ...next.envelope,
      payload: { ...(a as Record<string, unknown>), ...(b as Record<string, unknown>) },
    },
  };
}

/**
 * Folds repeated subagent.* events for the same child into a single timeline
 * card: keeps the first occurrence's position, shows the latest envelope.
 */
function foldSubagentItems(items: readonly ThreadTurnItem[]): readonly ThreadTurnItem[] {
  const children = new Map<string, number>();
  const localTasks = new Map<string, Map<string, number>>();
  const out: ThreadTurnItem[] = [];
  for (const item of items) {
    // Real child sessions can outlive a record. Bare task ids may be reused.
    if (item.type === "session_replaced" || (item.type === "event" && item.kind === "session_closed")) {
      localTasks.delete(item.threadId);
    }
    if (item.type === "event" && item.foldKey) {
      let firstIndex = children;
      if (!explicitChildThreadId(item.envelope)) {
        firstIndex = localTasks.get(item.threadId) ?? new Map<string, number>();
        localTasks.set(item.threadId, firstIndex);
      }
      const at = firstIndex.get(item.foldKey);
      if (at !== undefined) {
        const prev = out[at];
        out[at] = prev && prev.type === "event" ? mergeSubagentItem(prev, item) : item;
        continue;
      }
      firstIndex.set(item.foldKey, out.length);
    }
    out.push(item);
  }
  return out;
}

function toTurnItem(envelope: ThreadEventEnvelope): ThreadTurnItem {
  switch (envelope.kind) {
    case "session_replaced":
      return toSessionReplacedBanner(envelope);
    case "continuation_wake":
      return toContinuationWakeHint(envelope);
    default:
      return toEventTurnItem(envelope);
  }
}

function isCodexPlanStep(step: unknown): boolean {
  if (typeof step === "string") {
    return step.trim().length > 0;
  }
  if (typeof step !== "object" || step === null || Array.isArray(step)) {
    return false;
  }
  const { step: label, status } = step as Record<string, unknown>;
  return (
    typeof label === "string" &&
    label.trim().length > 0 &&
    (status === undefined ||
      status === "pending" ||
      status === "inProgress" ||
      status === "in_progress" ||
      status === "completed")
  );
}

/** Only the two exact Codex wire shapes are understood here. Retain unknown and mixed payloads. */
function codexPlanSignal(
  event: ThreadEventEnvelope,
): { turnId: string; kind: "fragment" | "checklist" } | null {
  const value = event.payload;
  if (event.kind !== "plan.updated" || typeof value !== "object" || value === null) {
    return null;
  }
  const keys = Object.keys(value);
  const { provider, turnId, delta, plan } = value as Record<string, unknown>;
  if (
    keys.length !== 3 ||
    !keys.includes("provider") ||
    !keys.includes("turnId") ||
    provider !== "codex" ||
    typeof turnId !== "string" ||
    !turnId.trim()
  ) {
    return null;
  }
  if (keys.includes("delta") && typeof delta === "string" && delta.trim()) {
    return { turnId, kind: "fragment" };
  }
  if (keys.includes("plan") && Array.isArray(plan) && plan.length > 0) {
    for (const step of plan) {
      if (!isCodexPlanStep(step)) {
        return null;
      }
    }
    return { turnId, kind: "checklist" };
  }
  return null;
}

/** A later checklist replaces earlier wire fragments in the same turn, not an open preview. */
function hideSupersededCodexPlanFragments(
  events: readonly ThreadEventEnvelope[],
): readonly ThreadEventEnvelope[] {
  const laterPlans = new Map<string, Set<string>>();
  const superseded = new Set<ThreadEventEnvelope>();
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const event = events[i]!;
    const { threadId } = event;
    if (event.kind === "session_closed" || event.kind === "session_replaced") {
      laterPlans.delete(threadId);
    }
    const signal = codexPlanSignal(event);
    if (signal?.kind === "checklist") {
      const turns = laterPlans.get(threadId) ?? new Set();
      turns.add(signal.turnId);
      laterPlans.set(threadId, turns);
    } else if (signal?.kind === "fragment" && laterPlans.get(threadId)?.has(signal.turnId)) {
      superseded.add(event);
    }
  }
  return superseded.size > 0 ? events.filter((event) => !superseded.has(event)) : events;
}

/**
 * Projects a thread's retained envelope window into sequence-ordered
 * turn-items. Pure: same input always yields the same output, no I/O.
 * Invalid envelopes (failing the shared type guard) are silently dropped,
 * matching the transport layer's own validation boundary.
 *
 * Defensive dedup by sequence (last occurrence wins): ThreadStreamClient
 * already guarantees unique sequences in steady state, but a reconnect can
 * transiently hand this function an overlapping window (e.g. a snapshot
 * replay and a buffered live envelope for the same sequence observed before
 * reconciliation settles). Collapsing duplicates here keeps the rendered
 * timeline consistent -- one turn-item per sequence -- regardless of how
 * that transient overlap is shaped upstream. The Codex plan pass is display-only
 * and may omit earlier fragments already represented by a later checklist.
 */
export function projectTurnItems(events: readonly unknown[]): readonly ThreadTurnItem[] {
  const valid = events.filter(isThreadEventEnvelope);
  const bySequence = new Map<number, ThreadEventEnvelope>();
  for (const envelope of valid) {
    bySequence.set(envelope.sequence, envelope);
  }
  const sorted = [...bySequence.values()].toSorted((a, b) => a.sequence - b.sequence);
  const merged = mergeAssistantDeltaEnvelopes(sorted);
  return foldSubagentItems(hideSupersededCodexPlanFragments(merged).map(toTurnItem));
}

export interface ThreadSnapshotProjection {
  readonly items: readonly ThreadTurnItem[];
  readonly lifecycle: ThreadLifecycleProjection;
  readonly background: readonly BackgroundWorkProjectionItem[];
  readonly lineage: readonly SubagentLineageItem[];
  readonly lastSequence: number;
}

/**
 * Projects a thread's envelope window into all derived views in one pure pass:
 * merged timeline items, 8-state run lifecycle, background jobs, and subagent lineage.
 */
export function projectThreadSnapshot(events: readonly unknown[]): ThreadSnapshotProjection {
  const items = projectTurnItems(events);
  const lifecycle = projectThreadLifecycle(events);
  const background = projectBackgroundWork(events);
  const lineage = projectThreadLineage(events);
  return {
    items,
    lifecycle,
    background,
    lineage,
    lastSequence: lifecycle.lastSequence,
  };
}

export interface ScrollAnchorInput {
  /** Whether the viewport was scrolled to (or within tolerance of) the bottom before this update. */
  readonly wasAtBottom: boolean;
  /** Whether the user has deliberately scrolled up and is reading history. */
  readonly isUserScrolledUp: boolean;
  readonly previousItemCount: number;
  readonly nextItemCount: number;
}

/**
 * Decides whether the timeline should auto-scroll ("stick") to the bottom
 * after a projection update. A deliberate upward scroll always wins -- new
 * events never yank focus away from history the user is reading. When the
 * item count didn't grow (e.g. a snapshot reconciliation), the previous
 * bottom-anchored state is preserved as-is.
 */
export function shouldStickToBottom(input: ScrollAnchorInput): boolean {
  if (input.isUserScrolledUp) {
    return false;
  }
  if (input.nextItemCount <= input.previousItemCount) {
    return input.wasAtBottom;
  }
  return input.wasAtBottom;
}

export {
  filterUnconfirmedOptimistic,
  historyMessageToTurnItem,
  mergeThreadTimeline,
  optimisticMessageToTurnItem,
  ThreadHistoryState,
  type MergeThreadTimelineInput,
  type OptimisticUserMessage,
  type ThreadHistoryStateOptions,
} from "./thread-history.js";

export {
  mergeActiveBackgroundJobs,
  mergeAssistantDeltaEnvelopes,
  projectBackgroundWork,
  projectThreadLifecycle,
  projectThreadLineage,
  type BackgroundWorkProjectionItem,
  type BackgroundWorkStatus,
  type RunLifecycleState,
  type SubagentLineageItem,
  type ThreadLifecycleProjection,
} from "./thread-projections.js";
