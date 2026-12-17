/**
 * K8-3: Live Chat-Run -> ThreadEventsSubsystem bridge.
 *
 * Translates gateway `"chat"` broadcast payloads (`delta` / `final` / `aborted` / `error`)
 * into idempotent thread registrations, validated run-lifecycle transitions, continuation
 * active/idle updates, and deduplicated thread-event envelopes.
 *
 * Pure in-memory module: no timers, filesystem, network, or external dependencies.
 * Every `handleChatEvent` invocation is isolated in a `try/catch` so a malformed payload
 * or unexpected subsystem error can never disrupt live chat streaming.
 */
import type { ThreadEventsSubsystem } from "./thread-events-subsystem.js";
import { isValidTransition, type TerminalEndState } from "./thread-lifecycle.js";

export const CHAT_BRIDGE_STATES = Object.freeze(["delta", "final", "aborted", "error"] as const);
export type ChatBridgeState = (typeof CHAT_BRIDGE_STATES)[number];

export const CHAT_BRIDGE_EVENT_KINDS = Object.freeze({
  started: "run.started",
  final: "run.completed",
  aborted: "run.aborted",
  error: "run.failed",
} as const);

export const DEFAULT_MAX_TRACKED_RUNS = 2048;
const MAX_ERROR_MESSAGE_CHARS = 4096;

export type ChatBridgePayload = {
  runId?: unknown;
  sessionKey?: unknown;
  state?: unknown;
  agentId?: unknown;
  spawnedBy?: unknown;
  parentSessionKey?: unknown;
  seq?: unknown;
  stopReason?: unknown;
  errorMessage?: unknown;
  errorKind?: unknown;
};

export type ChatThreadEventsBridgeOptions = {
  /** Maximum recent `(threadId, runId)` entries kept for dedupe (FIFO eviction). */
  maxTrackedRuns?: number;
};

export type ChatThreadEventsBridge = {
  /** Ingest one gateway `"chat"` broadcast payload. Never throws. */
  handleChatEvent: (payload: unknown) => void;
  /** Count of currently tracked `(threadId, runId)` dedupe entries. */
  trackedRunCount: () => number;
  /** Clear internal dedupe state without mutating the underlying subsystem. */
  reset: () => void;
};

type TrackedRunPhase = "started" | "terminal";
type TerminalChatState = Exclude<ChatBridgeState, "delta">;

const TERMINAL_STATUS_BY_CHAT_STATE: Readonly<Record<TerminalChatState, TerminalEndState>> =
  Object.freeze({
    final: "completed",
    aborted: "aborted",
    error: "failed",
  });

function readNonEmptyString(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function readFiniteNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function isChatBridgeState(value: unknown): value is ChatBridgeState {
  return typeof value === "string" && (CHAT_BRIDGE_STATES as readonly string[]).includes(value);
}

function truncateErrorMessage(value: string): string {
  if (value.length <= MAX_ERROR_MESSAGE_CHARS) {
    return value;
  }
  return `${value.slice(0, MAX_ERROR_MESSAGE_CHARS)}…`;
}

/**
 * Infer a parent thread id for a subagent/child session when available.
 *
 * Resolution priority:
 *   1. Explicit `payload.spawnedBy` (populated by gateway chat broadcaster for subagent/ACP runs).
 *   2. Explicit `payload.parentSessionKey`.
 *   3. Nested `:subagent:` key prefix when the prefix itself is a complete multi-segment key
 *      (e.g. `agent:main:subagent:parent:subagent:child` -> `agent:main:subagent:parent`).
 *   4. Otherwise `undefined` (never fabricates a parent key from an incomplete prefix).
 */
export function inferParentThreadId(
  sessionKey: string,
  payload?: ChatBridgePayload,
): string | undefined {
  const threadId = readNonEmptyString(sessionKey);
  if (!threadId) {
    return undefined;
  }
  const spawnedBy = readNonEmptyString(payload?.spawnedBy);
  if (spawnedBy && spawnedBy !== threadId) {
    return spawnedBy;
  }
  const parentSessionKey = readNonEmptyString(payload?.parentSessionKey);
  if (parentSessionKey && parentSessionKey !== threadId) {
    return parentSessionKey;
  }
  const lower = threadId.toLowerCase();
  const markerIndex = lower.lastIndexOf(":subagent:");
  if (markerIndex > 0) {
    const prefix = threadId.slice(0, markerIndex).trim();
    const segments = prefix.split(":");
    if (segments.length >= 3 && segments.every((segment) => segment.trim().length > 0)) {
      return prefix;
    }
  }
  return undefined;
}

function transitionToRunning(
  subsystem: ThreadEventsSubsystem,
  threadId: string,
  runId: string,
): void {
  const current = subsystem.lifecycle.getState(threadId).state;
  if (current === "running") {
    return;
  }
  if (isValidTransition(current, "running")) {
    subsystem.lifecycle.markRunning(threadId);
    return;
  }
  if (isValidTransition(current, "queued")) {
    subsystem.lifecycle.markQueued(threadId, { runId });
    const afterQueued = subsystem.lifecycle.getState(threadId).state;
    if (isValidTransition(afterQueued, "running")) {
      subsystem.lifecycle.markRunning(threadId);
    }
  }
}

function transitionToTerminal(
  subsystem: ThreadEventsSubsystem,
  threadId: string,
  terminalStatus: TerminalEndState,
  detail: Record<string, unknown>,
  runId: string,
): void {
  const current = subsystem.lifecycle.getState(threadId).state;
  if (isValidTransition(current, terminalStatus)) {
    subsystem.lifecycle.markEnded(threadId, terminalStatus, detail);
    return;
  }
  transitionToRunning(subsystem, threadId, runId);
  const next = subsystem.lifecycle.getState(threadId).state;
  if (isValidTransition(next, terminalStatus)) {
    subsystem.lifecycle.markEnded(threadId, terminalStatus, detail);
  }
}

function ensureThreadRegistered(
  subsystem: ThreadEventsSubsystem,
  threadId: string,
  parentThreadId: string | undefined,
): void {
  const existing = subsystem.listThreads().find((row) => row.threadId === threadId);
  if (!existing) {
    subsystem.registerThread({
      threadId,
      ...(parentThreadId !== undefined ? { parentThreadId } : {}),
    });
    return;
  }
  if (existing.parentThreadId === undefined && parentThreadId !== undefined) {
    subsystem.registerThread({
      threadId,
      parentThreadId,
      ...(existing.title !== undefined ? { title: existing.title } : {}),
    });
  }
}

export function createChatThreadEventsBridge(
  subsystem: ThreadEventsSubsystem,
  options: ChatThreadEventsBridgeOptions = {},
): ChatThreadEventsBridge {
  if (
    !subsystem ||
    !subsystem.events ||
    typeof subsystem.events.append !== "function" ||
    !subsystem.lifecycle ||
    typeof subsystem.lifecycle.getState !== "function" ||
    typeof subsystem.registerThread !== "function" ||
    typeof subsystem.listThreads !== "function"
  ) {
    throw new TypeError("subsystem must be a valid ThreadEventsSubsystem");
  }
  const maxTrackedRuns = options.maxTrackedRuns ?? DEFAULT_MAX_TRACKED_RUNS;
  if (!Number.isInteger(maxTrackedRuns) || maxTrackedRuns < 1) {
    throw new TypeError("maxTrackedRuns must be an integer >= 1");
  }

  const trackedRuns = new Map<string, TrackedRunPhase>();

  function setTrackedRun(runKey: string, phase: TrackedRunPhase): void {
    // Refresh insertion order so active/recent runs stay at the tail of the FIFO map.
    if (trackedRuns.has(runKey)) {
      trackedRuns.delete(runKey);
    }
    trackedRuns.set(runKey, phase);
    while (trackedRuns.size > maxTrackedRuns) {
      const oldestKey = trackedRuns.keys().next().value;
      if (oldestKey === undefined) {
        break;
      }
      trackedRuns.delete(oldestKey);
    }
  }

  function processChatEvent(rawPayload: unknown): void {
    if (!rawPayload || typeof rawPayload !== "object") {
      return;
    }
    const payload = rawPayload as ChatBridgePayload;
    const threadId = readNonEmptyString(payload.sessionKey);
    const runId = readNonEmptyString(payload.runId);
    if (!threadId || !runId || !isChatBridgeState(payload.state)) {
      return;
    }

    const state = payload.state;
    const runKey = `${threadId}\u0000${runId}`;
    const existingPhase = trackedRuns.get(runKey);

    if (state === "delta") {
      // Deduplicate repeated streaming deltas and ignore late deltas for already-ended runs.
      if (existingPhase === "terminal") {
        return;
      }
      if (existingPhase === "started") {
        // A later frame may supply the parent before the first approval arrives.
        if (payload.spawnedBy !== undefined || payload.parentSessionKey !== undefined) {
          const parent = inferParentThreadId(threadId, payload);
          if (parent) {
            ensureThreadRegistered(subsystem, threadId, parent);
          }
        }
        return;
      }
      const parentThreadId = inferParentThreadId(threadId, payload);
      const agentId = readNonEmptyString(payload.agentId);
      const seq = readFiniteNumber(payload.seq);

      ensureThreadRegistered(subsystem, threadId, parentThreadId);
      setTrackedRun(runKey, "started");
      transitionToRunning(subsystem, threadId, runId);
      subsystem.continuation?.markThreadActive(threadId);
      subsystem.events.append(
        threadId,
        CHAT_BRIDGE_EVENT_KINDS.started,
        {
          runId,
          state: "running",
          ...(agentId !== undefined ? { agentId } : {}),
          ...(seq !== undefined ? { seq } : {}),
        },
        { commandId: runId },
      );
      return;
    }

    // Terminal state: "final" | "aborted" | "error".
    if (existingPhase === "terminal") {
      return;
    }
    const parentThreadId = inferParentThreadId(threadId, payload);
    const agentId = readNonEmptyString(payload.agentId);
    const seq = readFiniteNumber(payload.seq);
    const stopReason = readNonEmptyString(payload.stopReason);
    const rawErrorMessage = readNonEmptyString(payload.errorMessage);
    const errorMessage =
      rawErrorMessage !== undefined ? truncateErrorMessage(rawErrorMessage) : undefined;
    const errorKind = readNonEmptyString(payload.errorKind);
    const terminalStatus = TERMINAL_STATUS_BY_CHAT_STATE[state];

    ensureThreadRegistered(subsystem, threadId, parentThreadId);
    setTrackedRun(runKey, "terminal");

    const lifecycleDetail: Record<string, unknown> = {
      runId,
      state,
      ...(stopReason !== undefined ? { stopReason } : {}),
      ...(errorMessage !== undefined ? { errorMessage } : {}),
      ...(errorKind !== undefined ? { errorKind } : {}),
    };
    transitionToTerminal(subsystem, threadId, terminalStatus, lifecycleDetail, runId);
    subsystem.continuation?.markThreadIdle(threadId);
    subsystem.events.append(
      threadId,
      CHAT_BRIDGE_EVENT_KINDS[state],
      {
        runId,
        state,
        lifecycleState: terminalStatus,
        ...(agentId !== undefined ? { agentId } : {}),
        ...(seq !== undefined ? { seq } : {}),
        ...(stopReason !== undefined ? { stopReason } : {}),
        ...(errorMessage !== undefined ? { errorMessage } : {}),
        ...(errorKind !== undefined ? { errorKind } : {}),
      },
      { commandId: runId },
    );
  }

  function handleChatEvent(payload: unknown): void {
    try {
      processChatEvent(payload);
    } catch {
      // Isolate bridge errors so live chat streaming is never interrupted.
    }
  }

  return Object.freeze({
    handleChatEvent,
    trackedRunCount: () => trackedRuns.size,
    reset: () => {
      trackedRuns.clear();
    },
  });
}
