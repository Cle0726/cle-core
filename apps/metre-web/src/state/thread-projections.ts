// Pure thread-event projections for K8-3 W2:
//  - Assistant streaming delta merging (collapses per-run deltas into one item)
//  - 8-state RunLifecycleState projection (matching gateway thread-lifecycle.ts)
//  - Background work projection (background_work / continuation_wake / cancelled)
//  - Subagent lineage projection (subagent.* / sessions_spawn)
//
// Zero DOM access, zero gateway access, zero third-party brand names.
// Forward compatibility: unrecognized kinds never throw and only advance `lastSequence`.

import type { BackgroundWorkRecord, ThreadEventEnvelope } from "../transport/rpc-types.js";
import { isThreadEventEnvelope } from "../transport/rpc-types.js";

export type RunLifecycleState =
  | "idle"
  | "queued"
  | "running"
  | "waiting"
  | "interrupted"
  | "completed"
  | "failed"
  | "aborted";

export interface ThreadLifecycleProjection {
  readonly state: RunLifecycleState;
  readonly runId: string | null;
  readonly updatedAt: number | null;
  readonly lastSequence: number;
  readonly stopReason: string | null;
  readonly errorMessage: string | null;
  readonly isActive: boolean;
}

export type BackgroundWorkStatus = "running" | "completed" | "failed" | "cancelled";

export interface BackgroundWorkProjectionItem {
  readonly jobId: string;
  readonly status: BackgroundWorkStatus;
  readonly detail: unknown;
  readonly provider: string | null;
  readonly startedAt: number | null;
  readonly endedAt: number | null;
  readonly lastSequence: number;
}

export interface SubagentLineageItem {
  readonly childThreadId: string;
  readonly title: string;
  readonly status: string;
  readonly summary: string | null;
  readonly origin: string | null;
  readonly startedAt: number | null;
  readonly updatedAt: number | null;
  readonly lastSequence: number;
}

const VALID_RUN_STATES: ReadonlySet<string> = new Set([
  "idle",
  "queued",
  "running",
  "waiting",
  "interrupted",
  "completed",
  "failed",
  "aborted",
]);

const ACTIVE_RUN_STATES: ReadonlySet<RunLifecycleState> = new Set(["queued", "running", "waiting"]);

const ASSISTANT_DELTA_KINDS: ReadonlySet<string> = new Set([
  "assistant_message",
  "assistant_delta",
]);

const SUBAGENT_EVENT_KINDS: ReadonlySet<string> = new Set([
  "subagent.updated",
  "subagent.started",
  "subagent.completed",
  "subagent.failed",
  "subagent_spawn",
  "subagent_report",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readString(record: Record<string, unknown>, key: string): string | null {
  const value = record[key];
  return typeof value === "string" && value.length > 0 ? value : null;
}

function readTrimmedString(record: Record<string, unknown>, key: string): string | null {
  const value = record[key];
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function readFiniteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function unwrapPayloadData(payload: unknown): {
  readonly outer: Record<string, unknown> | null;
  readonly inner: Record<string, unknown> | null;
} {
  if (!isRecord(payload)) {
    return { outer: null, inner: null };
  }
  return {
    outer: payload,
    inner: isRecord(payload.data) ? payload.data : null,
  };
}

function readFieldString(payload: unknown, key: string): string | null {
  const { outer, inner } = unwrapPayloadData(payload);
  return (outer ? readTrimmedString(outer, key) : null) ?? (inner ? readTrimmedString(inner, key) : null);
}

interface ExtractedAssistantChunk {
  readonly runKey: string | null;
  readonly text: string | null;
  readonly delta: string | null;
  readonly isFinalReplace: boolean;
  readonly messageId: string | null;
  readonly runId: string | null;
  readonly turnId: string | null;
  readonly provider: string | null;
}

function extractAssistantChunk(envelope: ThreadEventEnvelope): ExtractedAssistantChunk | null {
  if (!ASSISTANT_DELTA_KINDS.has(envelope.kind)) {
    return null;
  }
  const { payload } = envelope;
  if (typeof payload === "string") {
    return payload.length > 0
      ? {
          runKey: envelope.commandId ? `cmd:${envelope.commandId}` : null,
          text: payload,
          delta: null,
          isFinalReplace: false,
          messageId: envelope.id ?? null,
          runId: envelope.commandId ?? null,
          turnId: null,
          provider: null,
        }
      : null;
  }
  const { outer, inner } = unwrapPayloadData(payload);
  if (!outer) {
    return null;
  }
  // Respect explicit non-assistant roles on shared kinds.
  const role = (readTrimmedString(outer, "role") ?? (inner ? readTrimmedString(inner, "role") : null))?.toLowerCase();
  if (role && role !== "assistant") {
    return null;
  }

  const text =
    readString(outer, "text") ??
    readString(outer, "content") ??
    readString(outer, "message") ??
    (inner
      ? (readString(inner, "text") ?? readString(inner, "content") ?? readString(inner, "message"))
      : null);
  const delta = readString(outer, "delta") ?? (inner ? readString(inner, "delta") : null);

  if (text === null && delta === null) {
    return null;
  }

  const runId =
    readTrimmedString(outer, "runId") ??
    (inner ? readTrimmedString(inner, "runId") : null) ??
    (typeof envelope.commandId === "string" && envelope.commandId.trim().length > 0
      ? envelope.commandId.trim()
      : null);
  const turnId =
    readTrimmedString(outer, "turnId") ?? (inner ? readTrimmedString(inner, "turnId") : null);
  const messageId =
    readTrimmedString(outer, "messageId") ??
    readTrimmedString(outer, "id") ??
    (inner ? (readTrimmedString(inner, "messageId") ?? readTrimmedString(inner, "id")) : null);
  const provider =
    readTrimmedString(outer, "provider") ?? (inner ? readTrimmedString(inner, "provider") : null);
  const state =
    (readTrimmedString(outer, "state") ?? (inner ? readTrimmedString(inner, "state") : null))?.toLowerCase();
  const isFinalReplace = state === "final" || outer.replace === true || inner?.replace === true;

  const runKey = runId
    ? `run:${runId}`
    : turnId
      ? `turn:${turnId}`
      : messageId
        ? `msg:${messageId}`
        : null;

  return {
    runKey,
    text,
    delta,
    isFinalReplace,
    messageId,
    runId,
    turnId,
    provider,
  };
}

function combineAssistantText(prev: string, next: ExtractedAssistantChunk): string {
  if (next.text !== null && next.text.length > 0) {
    // A final or replacement snapshot wins even when the sender repeats it in delta.
    if (next.isFinalReplace || next.text.startsWith(prev)) {
      return next.text;
    }
    if (next.delta !== null && next.delta.length > 0) {
      if (next.text === next.delta) {
        return prev + next.delta;
      }
      return next.text;
    }
    if (next.messageId !== null) {
      return next.text;
    }
    return prev + next.text;
  }
  if (next.delta !== null && next.delta.length > 0) {
    return prev + next.delta;
  }
  return prev;
}

function initialAssistantText(chunk: ExtractedAssistantChunk): string {
  return chunk.text ?? chunk.delta ?? "";
}

/**
 * Merges contiguous streaming `assistant_message` / `assistant_delta` envelopes
 * sharing the same run/turn/message key into one consolidated envelope per
 * contiguous assistant segment. Envelopes without a merge key or readable text
 * (such as opaque test fixtures) pass through completely unchanged.
 */
export function mergeAssistantDeltaEnvelopes(
  sorted: readonly ThreadEventEnvelope[],
): readonly ThreadEventEnvelope[] {
  const result: ThreadEventEnvelope[] = [];
  let active: {
    readonly runKey: string;
    readonly firstEnvelope: ThreadEventEnvelope;
    latestEnvelope: ThreadEventEnvelope;
    text: string;
    runId: string | null;
    turnId: string | null;
    messageId: string | null;
    provider: string | null;
    mergedSequences: number[];
    mergedCount: number;
  } | null = null;

  const flushActive = () => {
    if (!active) {
      return;
    }
    if (active.mergedCount === 1 && !isRecord(active.firstEnvelope.payload)) {
      // Single plain-string payload: keep original envelope untouched.
      result.push(active.firstEnvelope);
      active = null;
      return;
    }
    const basePayload = isRecord(active.firstEnvelope.payload) ? active.firstEnvelope.payload : {};
    const normalizedPayload: Record<string, unknown> = {
      ...basePayload,
      role: "assistant",
      text: active.text,
      ...(active.runId ? { runId: active.runId } : {}),
      ...(active.turnId ? { turnId: active.turnId } : {}),
      ...(active.messageId ? { messageId: active.messageId } : {}),
      ...(active.provider ? { provider: active.provider } : {}),
      ...(active.mergedCount > 1 ? { mergedSequences: active.mergedSequences } : {}),
    };
    // Remove raw nested `delta`/`data` conflict keys only if we actually merged multiple chunks.
    if (active.mergedCount > 1) {
      delete normalizedPayload.delta;
    }
    result.push({
      ...active.firstEnvelope,
      kind: "assistant_message",
      at: active.latestEnvelope.at ?? active.firstEnvelope.at,
      payload: normalizedPayload,
    });
    active = null;
  };

  for (const envelope of sorted) {
    const chunk = extractAssistantChunk(envelope);
    if (!chunk) {
      flushActive();
      result.push(envelope);
      continue;
    }
    if (!chunk.runKey) {
      flushActive();
      // Normalize single envelope with nested `data.text`/`data.delta` without merging across turns.
      if (isRecord(envelope.payload) && isRecord(envelope.payload.data)) {
        const text = initialAssistantText(chunk);
        result.push({
          ...envelope,
          kind: "assistant_message",
          payload: {
            ...envelope.payload,
            role: "assistant",
            text,
          },
        });
      } else {
        result.push(envelope);
      }
      continue;
    }
    if (active && active.runKey === chunk.runKey) {
      active.text = combineAssistantText(active.text, chunk);
      active.latestEnvelope = envelope;
      active.runId = chunk.runId ?? active.runId;
      active.turnId = chunk.turnId ?? active.turnId;
      active.messageId = chunk.messageId ?? active.messageId;
      active.provider = chunk.provider ?? active.provider;
      active.mergedSequences.push(envelope.sequence);
      active.mergedCount += 1;
      continue;
    }
    flushActive();
    active = {
      runKey: chunk.runKey,
      firstEnvelope: envelope,
      latestEnvelope: envelope,
      text: initialAssistantText(chunk),
      runId: chunk.runId,
      turnId: chunk.turnId,
      messageId: chunk.messageId,
      provider: chunk.provider,
      mergedSequences: [envelope.sequence],
      mergedCount: 1,
    };
  }
  flushActive();
  return result;
}

function toSortedValidEnvelopes(events: readonly unknown[]): readonly ThreadEventEnvelope[] {
  const valid = events.filter(isThreadEventEnvelope);
  const bySequence = new Map<number, ThreadEventEnvelope>();
  for (const envelope of valid) {
    bySequence.set(envelope.sequence, envelope);
  }
  return [...bySequence.values()].toSorted((a, b) => a.sequence - b.sequence);
}

function resolveLifecycleStateFromEnvelope(envelope: ThreadEventEnvelope): {
  readonly state: RunLifecycleState;
  readonly stopReason?: string | null;
  readonly errorMessage?: string | null;
} | null {
  const { outer, inner } = unwrapPayloadData(envelope.payload);
  switch (envelope.kind) {
    case "lifecycle": {
      const state = readFieldString(envelope.payload, "state")?.toLowerCase();
      if (state && VALID_RUN_STATES.has(state)) {
        return { state: state as RunLifecycleState };
      }
      return null;
    }
    case "agent_lifecycle": {
      const phase =
        readFieldString(envelope.payload, "phase")?.toLowerCase() ??
        readFieldString(envelope.payload, "state")?.toLowerCase();
      const aborted = outer?.aborted === true || inner?.aborted === true;
      const stopReason = readFieldString(envelope.payload, "stopReason");
      const errorMessage =
        readFieldString(envelope.payload, "errorMessage") ?? readFieldString(envelope.payload, "error");
      if (phase === "queued") {
        return { state: "queued" };
      }
      if (phase === "start" || phase === "running" || phase === "finishing") {
        return { state: "running" };
      }
      if (phase === "waiting") {
        return { state: "waiting" };
      }
      if (phase === "interrupted") {
        return { state: "interrupted", stopReason };
      }
      if (phase === "aborted" || (phase === "end" && aborted)) {
        return { state: "aborted", stopReason };
      }
      if (phase === "error" || phase === "failed") {
        return { state: "failed", stopReason, errorMessage };
      }
      if (phase === "end" || phase === "completed") {
        return { state: "completed", stopReason };
      }
      return null;
    }
    case "run.started":
      return { state: "running" };
    case "run.completed":
    case "turn_completed":
      return { state: "completed", stopReason: readFieldString(envelope.payload, "stopReason") };
    case "run.aborted":
      return { state: "aborted", stopReason: readFieldString(envelope.payload, "stopReason") };
    case "run.failed":
      return {
        state: "failed",
        stopReason: readFieldString(envelope.payload, "stopReason"),
        errorMessage: readFieldString(envelope.payload, "errorMessage"),
      };
    case "turn_failed": {
      const status = readFieldString(envelope.payload, "status")?.toLowerCase();
      const failure = outer && isRecord(outer.failure) ? outer.failure : null;
      const errorMessage =
        (failure ? readTrimmedString(failure, "message") : null) ??
        readFieldString(envelope.payload, "errorMessage") ??
        readFieldString(envelope.payload, "message");
      if (status === "interrupted" || status === "cancelled") {
        return { state: "interrupted", errorMessage };
      }
      return { state: "failed", errorMessage };
    }
    case "provider_turn.updated": {
      const status = readFieldString(envelope.payload, "status")?.toLowerCase();
      if (status === "running") {
        return { state: "running" };
      }
      if (status === "queued") {
        return { state: "queued" };
      }
      if (status === "waiting") {
        return { state: "waiting" };
      }
      return null;
    }
    case "approval_request":
    case "pending_request": {
      const status =
        readFieldString(envelope.payload, "status")?.toLowerCase() ??
        readFieldString(envelope.payload, "state")?.toLowerCase();
      if (status === "pending") {
        return { state: "waiting" };
      }
      return null;
    }
    case "session_closed":
      return { state: "interrupted" };
    default:
      return null;
  }
}

/**
 * Pure 8-state run-lifecycle projector (`idle` / `queued` / `running` /
 * `waiting` / `interrupted` / `completed` / `failed` / `aborted`).
 * Unknown event kinds only advance `lastSequence` and never throw.
 */
export function projectThreadLifecycle(events: readonly unknown[]): ThreadLifecycleProjection {
  const sorted = toSortedValidEnvelopes(events);
  let state: RunLifecycleState = "idle";
  let runId: string | null = null;
  let updatedAt: number | null = null;
  let lastSequence = 0;
  let stopReason: string | null = null;
  let errorMessage: string | null = null;

  for (const envelope of sorted) {
    lastSequence = Math.max(lastSequence, envelope.sequence);
    const transition = resolveLifecycleStateFromEnvelope(envelope);
    if (!transition) {
      continue;
    }
    state = transition.state;
    runId =
      readFieldString(envelope.payload, "runId") ??
      readFieldString(envelope.payload, "turnId") ??
      (typeof envelope.commandId === "string" && envelope.commandId.trim().length > 0
        ? envelope.commandId.trim()
        : runId);
    const { outer, inner } = unwrapPayloadData(envelope.payload);
    updatedAt =
      readFiniteNumber(outer?.endedAt) ??
      readFiniteNumber(inner?.endedAt) ??
      readFiniteNumber(outer?.startedAt) ??
      readFiniteNumber(inner?.startedAt) ??
      readFiniteNumber(envelope.at) ??
      updatedAt;
    stopReason = transition.stopReason ?? (state === "running" || state === "queued" ? null : stopReason);
    errorMessage =
      transition.errorMessage ?? (state === "running" || state === "queued" || state === "completed" ? null : errorMessage);
  }

  return {
    state,
    runId,
    updatedAt,
    lastSequence,
    stopReason,
    errorMessage,
    isActive: ACTIVE_RUN_STATES.has(state),
  };
}

/**
 * Pure background-work projector from `background_work`, `continuation_wake`,
 * and `continuation_cancelled` envelopes. Returns jobs sorted oldest-first.
 */
export function projectBackgroundWork(
  events: readonly unknown[],
): readonly BackgroundWorkProjectionItem[] {
  const sorted = toSortedValidEnvelopes(events);
  const byJobId = new Map<string, BackgroundWorkProjectionItem>();

  for (const envelope of sorted) {
    const { outer, inner } = unwrapPayloadData(envelope.payload);
    if (envelope.kind === "background_work") {
      const jobId =
        readFieldString(envelope.payload, "jobId") ??
        readFieldString(envelope.payload, "id") ??
        readFieldString(envelope.payload, "toolCallId");
      if (!jobId) {
        continue;
      }
      const rawStatus = readFieldString(envelope.payload, "status")?.toLowerCase() ?? "running";
      const status: BackgroundWorkStatus =
        rawStatus === "completed" || rawStatus === "done"
          ? "completed"
          : rawStatus === "failed"
            ? "failed"
            : rawStatus === "cancelled" || rawStatus === "interrupted"
              ? "cancelled"
              : "running";
      const existing = byJobId.get(jobId);
      const startedAt =
        readFiniteNumber(outer?.startedAt) ??
        readFiniteNumber(inner?.startedAt) ??
        existing?.startedAt ??
        readFiniteNumber(envelope.at);
      const endedAt =
        status === "running"
          ? null
          : (readFiniteNumber(outer?.endedAt) ??
            readFiniteNumber(inner?.endedAt) ??
            readFiniteNumber(envelope.at) ??
            existing?.endedAt ??
            null);
      byJobId.set(jobId, {
        jobId,
        status,
        detail: outer?.detail ?? inner?.detail ?? outer?.command ?? inner?.command ?? outer?.summary ?? inner?.summary ?? existing?.detail,
        provider: readFieldString(envelope.payload, "provider") ?? existing?.provider ?? null,
        startedAt,
        endedAt,
        lastSequence: envelope.sequence,
      });
      continue;
    }

    if (envelope.kind === "continuation_wake" || envelope.kind === "continuation_cancelled") {
      const jobId = readFieldString(envelope.payload, "jobId");
      if (!jobId) {
        continue;
      }
      const existing = byJobId.get(jobId);
      const status: BackgroundWorkStatus =
        envelope.kind === "continuation_wake" ? "completed" : "cancelled";
      byJobId.set(jobId, {
        jobId,
        status,
        detail: outer?.detail ?? inner?.detail ?? existing?.detail,
        provider: readFieldString(envelope.payload, "provider") ?? existing?.provider ?? null,
        startedAt: readFiniteNumber(outer?.startedAt) ?? readFiniteNumber(inner?.startedAt) ?? existing?.startedAt ?? null,
        endedAt: readFiniteNumber(outer?.endedAt) ?? readFiniteNumber(inner?.endedAt) ?? readFiniteNumber(envelope.at) ?? null,
        lastSequence: envelope.sequence,
      });
    }
  }

  return [...byJobId.values()].toSorted(
    (a, b) => (a.startedAt ?? a.lastSequence) - (b.startedAt ?? b.lastSequence),
  );
}

/**
 * Combines `thread.background.list` RPC records with event-projected active
 * background jobs so callers get one deduplicated active-job list.
 */
export function mergeActiveBackgroundJobs(
  rpcJobs: readonly BackgroundWorkRecord[],
  projected: readonly BackgroundWorkProjectionItem[],
): readonly BackgroundWorkRecord[] {
  const byJobId = new Map<string, BackgroundWorkRecord>();
  for (const job of rpcJobs) {
    if (job.jobId) {
      byJobId.set(job.jobId, job);
    }
  }
  for (const item of projected) {
    if (item.status === "running") {
      if (!byJobId.has(item.jobId)) {
        const detailStr =
          typeof item.detail === "string" && item.detail.trim().length > 0
            ? item.detail.trim()
            : undefined;
        byJobId.set(item.jobId, {
          jobId: item.jobId,
          ...(detailStr ? { detail: detailStr } : {}),
          startedAt: item.startedAt ?? 0,
        });
      }
    } else {
      byJobId.delete(item.jobId);
    }
  }
  return [...byJobId.values()].toSorted((a, b) => a.startedAt - b.startedAt);
}

/**
 * Pure subagent lineage projector from `subagent.*` events (and `sessions_spawn`
 * tool calls carrying a child session key).
 */
export function projectThreadLineage(events: readonly unknown[]): readonly SubagentLineageItem[] {
  const sorted = toSortedValidEnvelopes(events);
  const byChildId = new Map<string, SubagentLineageItem>();

  for (const envelope of sorted) {
    const isSubagent = SUBAGENT_EVENT_KINDS.has(envelope.kind);
    const isSpawnTool =
      envelope.kind === "tool_call" &&
      readFieldString(envelope.payload, "name") === "sessions_spawn";
    if (!isSubagent && !isSpawnTool) {
      continue;
    }
    const { outer, inner } = unwrapPayloadData(envelope.payload);
    const resultRecord =
      outer && isRecord(outer.result)
        ? outer.result
        : inner && isRecord(inner.result)
          ? inner.result
          : null;
    const childThreadId =
      readFieldString(envelope.payload, "childThreadId") ??
      readFieldString(envelope.payload, "childSessionKey") ??
      readFieldString(envelope.payload, "sessionKey") ??
      (resultRecord
        ? (readTrimmedString(resultRecord, "childSessionKey") ??
          readTrimmedString(resultRecord, "childThreadId") ??
          readTrimmedString(resultRecord, "sessionKey"))
        : null);
    if (!childThreadId) {
      continue;
    }
    const existing = byChildId.get(childThreadId);
    const title =
      readFieldString(envelope.payload, "title") ??
      readFieldString(envelope.payload, "label") ??
      readFieldString(envelope.payload, "task") ??
      existing?.title ??
      "子会话";
    const status =
      readFieldString(envelope.payload, "status") ??
      (envelope.kind === "subagent.completed" || envelope.kind === "subagent_report"
        ? "completed"
        : envelope.kind === "subagent.failed"
          ? "failed"
          : envelope.kind === "subagent.started" || envelope.kind === "subagent_spawn"
            ? "running"
            : existing?.status ?? "running");
    const summary =
      readFieldString(envelope.payload, "summary") ??
      readFieldString(envelope.payload, "report") ??
      readFieldString(envelope.payload, "message") ??
      existing?.summary ??
      null;
    const origin =
      readFieldString(envelope.payload, "origin") ??
      readFieldString(envelope.payload, "provider") ??
      existing?.origin ??
      null;
    const startedAt =
      readFiniteNumber(outer?.startedAt) ??
      readFiniteNumber(inner?.startedAt) ??
      existing?.startedAt ??
      readFiniteNumber(envelope.at);
    const updatedAt = readFiniteNumber(envelope.at) ?? existing?.updatedAt ?? startedAt;

    byChildId.set(childThreadId, {
      childThreadId,
      title,
      status,
      summary,
      origin,
      startedAt,
      updatedAt,
      lastSequence: envelope.sequence,
    });
  }

  return [...byChildId.values()].toSorted(
    (a, b) => (a.startedAt ?? a.lastSequence) - (b.startedAt ?? b.lastSequence),
  );
}
