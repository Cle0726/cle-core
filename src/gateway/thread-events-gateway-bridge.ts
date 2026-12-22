/**
 * K8-3 PR-0a: gateway broadcast -> ThreadEventsSubsystem bridge.
 *
 * Completes the three G2 gaps left after the chat-run bridge landed:
 *   1. `"agent"` stream events (lifecycle / assistant / tool / item / thinking /
 *      command_output / patch / error) become thread-event envelopes, with
 *      `lifecycle` phases advancing the run-state tracker;
 *   2. `exec.approval.*` / `plugin.approval.*` request/resolve broadcasts become
 *      pending-request records (with the approval family preserved in the
 *      event payload), so a reconnecting front end can replay them;
 *   3. compaction / new-session signals become `session_replaced` envelopes.
 *
 * The bridge only *observes* broadcast payloads -- it never mutates, filters,
 * reorders or suppresses the existing `"chat"` / `"agent"` frames delivered to
 * legacy Control UI clients. Every handler invocation is isolated in try/catch
 * so a malformed payload can never break live gateway streaming.
 *
 * Pure in-memory module: no timers, filesystem, network or third-party imports.
 */
import {
  SESSION_REPLACEMENT_RECORDED,
  mapSessionEndReasonToReplacedReason,
  recordSessionReplacedEvent,
} from "./thread-events-session-replacement.js";
import type { ThreadEventsSubsystem } from "./thread-events-subsystem.js";
import { isValidTransition, type TerminalEndState } from "./thread-lifecycle.js";

export const AGENT_BRIDGE_EVENT_KINDS = Object.freeze({
  assistant: "assistant_message",
  tool: "tool_call",
  item: "agent_item",
  thinking: "agent_thinking",
  commandOutput: "command_output.delta",
  patch: "agent_patch",
  error: "agent_error",
  lifecycle: "agent_lifecycle",
} as const);

/**
 * K8-3 K1: event kind for the user's own `chat.send` turn landing in the
 * thread-event log (fired by the `"chat.user_message"` broadcast below).
 */
export const CHAT_USER_MESSAGE_EVENT_KIND = "user_message";

const AGENT_STREAM_TO_KIND: Readonly<Record<string, string>> = Object.freeze({
  assistant: AGENT_BRIDGE_EVENT_KINDS.assistant,
  tool: AGENT_BRIDGE_EVENT_KINDS.tool,
  item: AGENT_BRIDGE_EVENT_KINDS.item,
  thinking: AGENT_BRIDGE_EVENT_KINDS.thinking,
  command_output: AGENT_BRIDGE_EVENT_KINDS.commandOutput,
  patch: AGENT_BRIDGE_EVENT_KINDS.patch,
  error: AGENT_BRIDGE_EVENT_KINDS.error,
});

const RESOLVED_APPROVAL_EVENTS: ReadonlySet<string> = new Set([
  "exec.approval.resolved",
  "plugin.approval.resolved",
]);

const REQUESTED_APPROVAL_EVENTS: ReadonlyMap<string, { kind: string; source: string }> = new Map([
  ["exec.approval.requested", { kind: "exec", source: "exec_approval" }],
  ["plugin.approval.requested", { kind: "plugin", source: "session_action_approval" }],
]);

function readString(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function readRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : undefined;
}

function readFiniteNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

/**
 * Resolve the thread an approval broadcast belongs to. Legacy events carry
 * `sessionKey` on the request object; some plugin events only carry `agentId`,
 * which maps to the conventional main-session key.
 */
export function inferApprovalThreadId(payload: unknown): string | null {
  const record = readRecord(payload);
  if (!record) {
    return null;
  }
  const request = readRecord(record.request);
  const sessionKey =
    readString(record.sessionKey) ?? readString(request?.sessionKey) ?? readString(record.threadId);
  if (sessionKey) {
    return sessionKey;
  }
  const agentId = readString(record.agentId) ?? readString(request?.agentId);
  return agentId ? `agent:${agentId}:main` : null;
}
function advanceAgentLifecycle(
  subsystem: ThreadEventsSubsystem,
  threadId: string,
  phase: string,
  detail: Record<string, unknown>,
): void {
  const current = subsystem.lifecycle.getState(threadId).state;
  if (phase === "start" || phase === "running") {
    if (current === "running") {
      return;
    }
    if (isValidTransition(current, "queued")) {
      subsystem.lifecycle.markQueued(threadId, detail);
    }
    if (isValidTransition(subsystem.lifecycle.getState(threadId).state, "running")) {
      subsystem.lifecycle.markRunning(threadId);
    }
    return;
  }
  if (phase === "waiting") {
    if (isValidTransition(current, "waiting")) {
      subsystem.lifecycle.markWaiting(threadId, detail);
    }
    return;
  }
  if (phase === "interrupted" || (phase === "end" && detail.aborted === true)) {
    if (isValidTransition(current, "interrupted")) {
      subsystem.lifecycle.markInterrupted(threadId, detail);
    }
    return;
  }
  if (phase === "end" || phase === "error" || phase === "failed" || phase === "completed") {
    const status: TerminalEndState =
      phase === "error" || phase === "failed"
        ? "failed"
        : phase === "end" && detail.aborted === true
          ? "aborted"
          : "completed";
    if (isValidTransition(current, status)) {
      subsystem.lifecycle.markEnded(threadId, status, detail);
      return;
    }
    // A late subscriber can see the terminal frame without its start. Running
    // is a local transition and does not add a synthetic queued replay event.
    if (isValidTransition(current, "running")) {
      subsystem.lifecycle.markRunning(threadId);
      subsystem.lifecycle.markEnded(threadId, status, detail);
      return;
    }
    const previous = readRecord(subsystem.lifecycle.getState(threadId).detail);
    if (detail.runId && previous?.runId === detail.runId) {
      return;
    }
    if (isValidTransition(current, "queued")) {
      subsystem.lifecycle.markQueued(threadId, detail);
      subsystem.lifecycle.markRunning(threadId);
      subsystem.lifecycle.markEnded(threadId, status, detail);
    }
  }
}

function processAgentEvent(subsystem: ThreadEventsSubsystem, payload: unknown): void {
  const record = readRecord(payload);
  if (!record) {
    return;
  }
  const threadId = readString(record.sessionKey);
  if (!threadId) {
    return;
  }
  const stream = readString(record.stream);
  if (!stream) {
    return;
  }
  const data = readRecord(record.data);
  if (!data) {
    return;
  }
  const runId = readString(record.runId);
  const agentId = readString(record.agentId);
  const seq = readFiniteNumber(record.seq);
  const basePayload = {
    ...(runId !== undefined ? { runId } : {}),
    stream,
    ...(agentId !== undefined ? { agentId } : {}),
    ...(seq !== undefined ? { seq } : {}),
    data,
  };

  if (!subsystem.listThreads().some((row) => row.threadId === threadId)) {
    // `agentId` is the owning agent (e.g. "main"), not a parent *session* key;
    // only explicit spawnedBy/parentSessionKey are safe to treat as a parent.
    const parentThreadId = readString(record.spawnedBy) ?? readString(record.parentSessionKey);
    subsystem.registerThread({
      threadId,
      ...(parentThreadId !== undefined && parentThreadId !== threadId ? { parentThreadId } : {}),
    });
  }

  if (stream === "lifecycle") {
    const phase = readString(data.phase) ?? "unknown";
    const detail = {
      ...basePayload,
      phase,
      ...(readFiniteNumber(data.startedAt) !== undefined ? { startedAt: data.startedAt } : {}),
      ...(readFiniteNumber(data.endedAt) !== undefined ? { endedAt: data.endedAt } : {}),
      ...(readString(data.stopReason) !== undefined ? { stopReason: data.stopReason } : {}),
      ...(data.aborted === true ? { aborted: true } : {}),
    };
    advanceAgentLifecycle(subsystem, threadId, phase, detail);
    // The detailed phase envelope is distinct from the store's validated
    // `lifecycle` kind (which only carries queued/waiting/interrupted) so
    // running/completed/error phases cannot corrupt the state-machine payload.
    subsystem.events.append(threadId, AGENT_BRIDGE_EVENT_KINDS.lifecycle, detail, {
      ...(runId !== undefined ? { commandId: runId } : {}),
    });
    return;
  }

  const kind = AGENT_STREAM_TO_KIND[stream];
  if (!kind) {
    return;
  }
  subsystem.events.append(threadId, kind, basePayload, {
    ...(runId !== undefined ? { commandId: runId } : {}),
  });
}

function processApprovalEvent(
  subsystem: ThreadEventsSubsystem,
  event: string,
  payload: unknown,
): void {
  const record = readRecord(payload);
  if (!record) {
    return;
  }
  const approvalId = readString(record.id);
  if (!approvalId) {
    return;
  }
  // Resolve events usually carry only the approval id; find the thread through
  // the already-registered pending record rather than requiring a sessionKey.
  const pendingById = subsystem.pending.get(approvalId);
  const threadId =
    inferApprovalThreadId(payload) ??
    (pendingById ? readString(pendingById.threadId) : undefined) ??
    subsystem
      .listThreads()
      .map((row) => row.threadId)
      .find((candidate) =>
        subsystem.pending.listPending(candidate).some((item) => item.id === approvalId),
      );
  if (!threadId) {
    return;
  }
  const request = readRecord(record.request);
  const family = event.startsWith("exec.") ? "exec" : "plugin";
  const at = readFiniteNumber(record.createdAtMs) ?? readFiniteNumber(record.ts);
  const expiresAt = readFiniteNumber(record.expiresAtMs);

  if (REQUESTED_APPROVAL_EVENTS.has(event)) {
    const meta = REQUESTED_APPROVAL_EVENTS.get(event)!;
    // The pending store emits exactly one `pending_request` envelope per
    // registration/transition; registering here (rather than appending directly)
    // keeps that stream authoritative and replayable for reconnecting clients.
    if (!subsystem.pending.get(approvalId)) {
      subsystem.pending.registerPending({
        id: approvalId,
        threadId,
        source: meta.source,
        ...(at !== undefined ? { at } : {}),
        ...(expiresAt !== undefined ? { expiresAt } : {}),
        payload: {
          approvalKind: meta.kind,
          approvalId,
          ...(request ?? {}),
        },
        commandId: approvalId,
      });
    }
    return;
  }

  if (RESOLVED_APPROVAL_EVENTS.has(event)) {
    const pending = subsystem.pending.get(approvalId);
    if (!pending || pending.state !== "pending") {
      return;
    }
    const decision = readString(record.decision);
    const resolvedAt = readFiniteNumber(record.ts);
    subsystem.pending.resolve(approvalId, {
      resolution: {
        ...(decision !== undefined ? { decision } : {}),
        ...(family === "exec" ? { approvalKind: "exec" } : { approvalKind: "plugin" }),
        ...(readString(record.resolvedBy) !== undefined ? { resolvedBy: record.resolvedBy } : {}),
      },
      ...(resolvedAt !== undefined ? { at: resolvedAt } : {}),
    });
  }
}

const MAX_SESSION_DEDUPE = 2048;

/**
 * K8-3 K1: project the user's own `chat.send` turn into a `user_message`
 * thread-event so the live timeline (and a reconnecting client replaying
 * history) can render it. Fired from `"chat.user_message"`, a dedicated
 * broadcast emitted once per accepted send (never on cached/in-flight/stop
 * replies) -- so no delta/final state machine or dedupe tracking is needed
 * here, unlike the `chat` bridge.
 */
function processChatUserMessageEvent(subsystem: ThreadEventsSubsystem, payload: unknown): void {
  const record = readRecord(payload);
  if (!record) {
    return;
  }
  const threadId = readString(record.sessionKey);
  const text = readString(record.text);
  const messageId = readString(record.messageId);
  if (!threadId || !text || !messageId) {
    return;
  }
  const runId = readString(record.runId);
  const agentId = readString(record.agentId);

  if (!subsystem.listThreads().some((row) => row.threadId === threadId)) {
    subsystem.registerThread({ threadId });
  }
  subsystem.events.append(
    threadId,
    CHAT_USER_MESSAGE_EVENT_KIND,
    {
      text,
      role: "user" as const,
      messageId,
      ...(agentId !== undefined ? { agentId } : {}),
    },
    { ...(runId !== undefined ? { commandId: runId } : {}) },
  );
}

function processSessionEvent(
  subsystem: ThreadEventsSubsystem,
  lastSessionEventByThread: Map<string, string>,
  event: string,
  payload: unknown,
): void {
  const record = readRecord(payload);
  if (!record) {
    return;
  }
  if ((record as { [SESSION_REPLACEMENT_RECORDED]?: true })[SESSION_REPLACEMENT_RECORDED]) {
    return;
  }
  const threadId = readString(record.sessionKey) ?? readString(record.threadId);
  if (!threadId) {
    return;
  }

  let reason: string | undefined;
  if (event === "session.operation") {
    if (readString(record.operation) !== "compact") {
      return;
    }
    if (
      readString(record.phase) !== "end" ||
      (record.compacted !== true && record.completed !== true)
    ) {
      return;
    }
    reason = "compaction";
  } else if (event === "sessions.changed") {
    const changedReason = readString(record.reason);
    if (changedReason === "compact" && record.compacted === true) {
      reason = "compaction";
    } else {
      reason = changedReason;
    }
  }
  if (!reason) {
    return;
  }
  const mapped = mapSessionEndReasonToReplacedReason(reason);
  if (!mapped) {
    return;
  }
  const previousSessionKey =
    readString(record.previousSessionKey) ?? readString(record.previousSessionId) ?? threadId;
  const newSessionKey =
    readString(record.newSessionKey) ?? readString(record.sessionId) ?? threadId;
  // Both the RPC (sessions.compact) and its follow-up session.operation broadcast
  // describe the same compaction. Suppress an exact repeat without deduping a
  // genuine later changeover with a different reason or destination.
  const key = [mapped, previousSessionKey, newSessionKey].join("\u0000");
  if (lastSessionEventByThread.get(threadId) === key) {
    return;
  }
  if (
    !lastSessionEventByThread.has(threadId) &&
    lastSessionEventByThread.size >= MAX_SESSION_DEDUPE
  ) {
    const oldest = lastSessionEventByThread.keys().next().value;
    if (oldest !== undefined) {
      lastSessionEventByThread.delete(oldest);
    }
  }
  lastSessionEventByThread.set(threadId, key);
  recordSessionReplacedEvent({
    threadId,
    reason: mapped,
    previousSessionKey,
    newSessionKey,
    subsystem,
  });
}

export type GatewayThreadEventsBridge = {
  /** Observe one gateway broadcast without mutating or suppressing the original frame. */
  handleBroadcast: (event: string, payload: unknown) => void;
};

/**
 * Build one observer bound to an explicit subsystem instance (no process-wide
 * state here, so tests and multiple gateways stay isolated).
 */
export function createGatewayThreadEventsBridge(
  subsystem: ThreadEventsSubsystem,
): GatewayThreadEventsBridge {
  if (!subsystem || typeof subsystem.events?.append !== "function") {
    throw new TypeError("subsystem must be a valid ThreadEventsSubsystem");
  }
  const lastSessionEventByThread = new Map<string, string>();
  return Object.freeze({
    handleBroadcast(event: string, payload: unknown): void {
      try {
        if (event === "agent") {
          processAgentEvent(subsystem, payload);
        } else if (event === "chat.user_message") {
          processChatUserMessageEvent(subsystem, payload);
        } else if (REQUESTED_APPROVAL_EVENTS.has(event) || RESOLVED_APPROVAL_EVENTS.has(event)) {
          processApprovalEvent(subsystem, event, payload);
        } else if (event === "session.operation" || event === "sessions.changed") {
          processSessionEvent(subsystem, lastSessionEventByThread, event, payload);
        }
      } catch {
        // Bridge failures must never interrupt live gateway broadcasts.
      }
    },
  });
}
