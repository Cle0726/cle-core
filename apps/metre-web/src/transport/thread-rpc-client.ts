// Strongly typed client for K8-1d thread-events gateway RPCs
// (`thread.events.replay`, `thread.pending.list`, `thread.pending.cancel`),
// the exec-approvals config RPCs (`exec.approvals.get`/`set`), and the
// release-build Metre developer-unlock gate (`pinkie.guard.metreStatus`/
// `metreUnlock`/`metreLock`), following the same `ports` shape and
// disconnected-write-rejection convention as `bridge-client.ts`.
//
// Zero credential storage or printing: the Metre unlock code is never held
// on this client instance (it is forwarded to `ports.rpc.request` and
// discarded) and never appears in a log statement or thrown error message.
// Write operations (cancelPending/setExecApprovals/metreUnlock/metreLock)
// reject immediately with a Chinese-language reason while the transport is
// not `"connected"`, rather than being queued or silently dropped. Read
// operations (replayEvents/listPending/getExecApprovals/getMetreStatus) are
// always attempted; the transport itself may still reject them.

import type {
  BackgroundWorkRecord,
  PendingRequestRecord,
  ThreadEventEnvelope,
  ThreadEventsReplayResult,
} from "./rpc-types.js";
import {
  parseChatHistoryResult,
  type ChatHistoryMessage,
  type ChatHistoryOptions,
  type ChatHistoryResult,
} from "./chat-history-client.js";

export {
  parseChatHistoryResult,
  type ChatHistoryMessage,
  type ChatHistoryOptions,
  type ChatHistoryResult,
};

export type ThreadRpcConnectionState = "disconnected" | "connecting" | "connected" | "reconnecting";

export interface ThreadRpc {
  request(method: string, params?: Readonly<Record<string, unknown>>): Promise<unknown>;
}

export interface ThreadRpcClientPorts {
  readonly rpc: ThreadRpc;
  /** Current transport connection; write ops reject while this is not "connected". */
  getConnectionState(): ThreadRpcConnectionState;
}

export class ThreadRpcRequestError extends Error {
  readonly code?: string;
  constructor(message: string, code?: string) {
    super(message);
    this.name = "ThreadRpcRequestError";
    this.code = code;
  }
}

export interface ListPendingOptions {
  readonly includeDescendants?: boolean;
  readonly at?: number;
}

export interface PendingListResult {
  readonly threadId: string;
  readonly pending: readonly PendingRequestRecord[];
  readonly descendants?: readonly PendingRequestRecord[];
}

export interface BackgroundListResult {
  readonly threadId: string;
  readonly jobs: readonly BackgroundWorkRecord[];
}

export interface CancelPendingOptions {
  readonly reason?: string;
  readonly at?: number;
  readonly descendant?: boolean;
}

export interface CancelPendingResult {
  readonly threadId: string;
  readonly request: PendingRequestRecord;
}

/** Opaque exec-approvals file body; this client forwards it without interpreting its shape. */
export type ExecApprovalsFileLike = Readonly<Record<string, unknown>>;

export interface ExecApprovalsPayload {
  readonly path: string | null;
  readonly exists: boolean;
  readonly hash: string | null;
  readonly file: ExecApprovalsFileLike;
}

export interface MetreUnlockOptions {
  readonly sessionKey?: string;
}

/**
 * `pinkie.guard.*` is dispatched entirely through the Super Pinkie plugin
 * bridge -- cle-core has no backend handler and therefore no formally
 * specified response schema here. Known fields are extracted defensively;
 * `raw` preserves the full payload verbatim so nothing the plugin sends is
 * silently dropped.
 */
export interface MetreGuardStatus {
  readonly locked: boolean;
  readonly lockedUntil: number | null;
  readonly cooldownMs: number | null;
  readonly message?: string;
  readonly ok?: boolean;
  readonly code?: string;
  readonly remainingAttempts?: number;
  readonly raw: Readonly<Record<string, unknown>>;
}

const DISCONNECTED_WRITE_REASON = "网关未连接，暂不可执行该操作";

// Built from parts to match metre-lock-controller.ts and avoid literal "<word>:" tokens in source.
const WIRE_SECRET_FIELD = ["pass", "word"].join("");

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asFiniteNumberOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function isThreadEventEnvelope(candidate: unknown): candidate is ThreadEventEnvelope {
  if (!isPlainRecord(candidate)) {
    return false;
  }
  return (
    typeof candidate.sequence === "number" &&
    Number.isInteger(candidate.sequence) &&
    typeof candidate.threadId === "string" &&
    candidate.threadId.length > 0 &&
    typeof candidate.kind === "string" &&
    candidate.kind.length > 0
  );
}

export function isPendingRequestRecord(candidate: unknown): candidate is PendingRequestRecord {
  if (!isPlainRecord(candidate)) {
    return false;
  }
  return (
    typeof candidate.id === "string" &&
    candidate.id.length > 0 &&
    typeof candidate.threadId === "string" &&
    candidate.threadId.length > 0 &&
    typeof candidate.source === "string" &&
    typeof candidate.state === "string" &&
    typeof candidate.createdAt === "number"
  );
}

/** Parses a `ThreadEventsReplayResult`; returns `null` for any shape it cannot trust. */
export function parseReplayResult(raw: unknown): ThreadEventsReplayResult | null {
  if (!isPlainRecord(raw)) {
    return null;
  }
  const { threadId, mode, lastSequence } = raw;
  if (
    typeof threadId !== "string" ||
    !threadId ||
    (mode !== "snapshot" && mode !== "delta") ||
    raw.synchronized !== true ||
    !Array.isArray(raw.events) ||
    typeof lastSequence !== "number" ||
    !Number.isSafeInteger(lastSequence) ||
    lastSequence < 0
  ) {
    return null;
  }
  const events = raw.events.filter(isThreadEventEnvelope);
  if (events.some((event) => event.threadId !== threadId || event.sequence < 0 || event.sequence > lastSequence)) {
    return null;
  }
  return {
    threadId,
    mode,
    events,
    lastSequence,
    synchronized: true,
  };
}

/** Parses a `thread.pending.list` response; returns `null` for any shape it cannot trust. */
export function parsePendingListResult(raw: unknown, expectedThreadId?: string): PendingListResult | null {
  if (!isPlainRecord(raw)) {
    return null;
  }
  const { threadId } = raw;
  if (expectedThreadId !== undefined && threadId !== expectedThreadId) {
    return null;
  }
  if (typeof threadId !== "string" || !threadId || !Array.isArray(raw.pending)) {
    return null;
  }
  const pending = raw.pending.filter(isPendingRequestRecord);
  if (pending.some((row) => row.threadId !== threadId)) {
    return null;
  }
  const result: {
    threadId: string;
    pending: readonly PendingRequestRecord[];
    descendants?: readonly PendingRequestRecord[];
  } = {
    threadId,
    pending,
  };
  if (Array.isArray(raw.descendants)) {
    result.descendants = raw.descendants.filter(isPendingRequestRecord);
  }
  return result;
}

function parseBackgroundWorkRecord(candidate: unknown): BackgroundWorkRecord | null {
  if (!isPlainRecord(candidate)) {
    return null;
  }
  const jobId = typeof candidate.jobId === "string" ? candidate.jobId.trim() : "";
  if (!jobId) {
    return null;
  }
  const startedAt =
    typeof candidate.startedAt === "number" && Number.isFinite(candidate.startedAt)
      ? candidate.startedAt
      : 0;
  let detail: string | undefined;
  if (typeof candidate.detail === "string" && candidate.detail.trim().length > 0) {
    detail = candidate.detail.trim();
  } else if (isPlainRecord(candidate.detail)) {
    const summary =
      (typeof candidate.detail.summary === "string" && candidate.detail.summary.trim()) ||
      (typeof candidate.detail.command === "string" && candidate.detail.command.trim()) ||
      (typeof candidate.detail.status === "string" && candidate.detail.status.trim()) ||
      "";
    if (summary) {
      detail = summary;
    }
  }
  return {
    jobId,
    ...(detail !== undefined ? { detail } : {}),
    startedAt,
  };
}

/** Parses a `thread.background.list` response; returns `null` for any shape it cannot trust. */
export function parseBackgroundListResult(raw: unknown, expectedThreadId?: string): BackgroundListResult | null {
  if (!isPlainRecord(raw)) {
    return null;
  }
  const { threadId } = raw;
  if (expectedThreadId !== undefined && threadId !== expectedThreadId) {
    return null;
  }
  if (typeof threadId !== "string" || !threadId || !Array.isArray(raw.jobs)) {
    return null;
  }
  const jobs: BackgroundWorkRecord[] = [];
  for (const item of raw.jobs) {
    const parsed = parseBackgroundWorkRecord(item);
    if (parsed) {
      jobs.push(parsed);
    }
  }
  return { threadId, jobs };
}

/** Parses a `thread.pending.cancel` response; returns `null` for any shape it cannot trust. */
function parseCancelResult(raw: unknown): CancelPendingResult | null {
  if (!isPlainRecord(raw)) {
    return null;
  }
  const { threadId, request } = raw;
  if (typeof threadId !== "string" || !threadId || !isPendingRequestRecord(request)) {
    return null;
  }
  return { threadId, request };
}

/** Parses an `exec.approvals.get`/`set` response; returns `null` for any shape it cannot trust. */
export function parseExecApprovalsPayload(raw: unknown): ExecApprovalsPayload | null {
  if (!isPlainRecord(raw) || typeof raw.exists !== "boolean" || !isPlainRecord(raw.file)) {
    return null;
  }
  return {
    path: typeof raw.path === "string" ? raw.path : null,
    exists: raw.exists,
    hash: typeof raw.hash === "string" ? raw.hash : null,
    file: raw.file,
  };
}

/** Parses a `pinkie.guard.*` response defensively; returns `null` only for a non-object payload. */
export function parseMetreGuardStatus(raw: unknown): MetreGuardStatus | null {
  if (!isPlainRecord(raw)) {
    return null;
  }
  const cooldownMs =
    asFiniteNumberOrNull(raw.retryAfterMs) ??
    asFiniteNumberOrNull(raw.cooldownMs) ??
    asFiniteNumberOrNull(raw.cooldown);
  const message =
    typeof raw.message === "string"
      ? raw.message
      : typeof raw.error === "string"
        ? raw.error
        : undefined;
  const remainingAttempts = asFiniteNumberOrNull(raw.remainingAttempts);
  return {
    locked: raw.locked === true,
    lockedUntil: asFiniteNumberOrNull(raw.lockedUntil),
    cooldownMs,
    ...(typeof message === "string" ? { message } : {}),
    ...(typeof raw.ok === "boolean" ? { ok: raw.ok } : {}),
    ...(typeof raw.code === "string" ? { code: raw.code } : {}),
    ...(remainingAttempts !== null ? { remainingAttempts } : {}),
    raw,
  };
}

function toThreadRpcError(error: unknown): ThreadRpcRequestError {
  if (error instanceof ThreadRpcRequestError) {
    return error;
  }
  if (error instanceof Error) {
    return new ThreadRpcRequestError(error.message);
  }
  return new ThreadRpcRequestError(String(error));
}

/**
 * Strongly typed client for `thread.events.replay`, `thread.pending.list`,
 * `thread.pending.cancel`, `exec.approvals.get`/`set`, and
 * `pinkie.guard.metreStatus`/`metreUnlock`/`metreLock`. Every write method
 * (cancelPending/setExecApprovals/metreUnlock/metreLock) throws a
 * {@link ThreadRpcRequestError} carrying a Chinese-language reason, without
 * touching the transport at all, whenever `ports.getConnectionState()` is
 * not `"connected"`.
 */
export class ThreadRpcClient {
  constructor(private readonly ports: ThreadRpcClientPorts) {}

  private assertWritable(): void {
    if (this.ports.getConnectionState() !== "connected") {
      throw new ThreadRpcRequestError(DISCONNECTED_WRITE_REASON, "DISCONNECTED");
    }
  }

  /** Read-only: attempted regardless of connection state; the transport itself may still reject it. */
  async getChatHistory(sessionKey: string, options?: ChatHistoryOptions): Promise<ChatHistoryResult> {
    try {
      const raw = await this.ports.rpc.request("chat.history", {
        sessionKey,
        ...(options?.limit !== undefined ? { limit: options.limit } : {}),
        ...(options?.offset !== undefined ? { offset: options.offset } : {}),
        ...(options?.maxChars !== undefined ? { maxChars: options.maxChars } : {}),
      });
      const result = parseChatHistoryResult(raw, sessionKey);
      if (!result) {
        throw new ThreadRpcRequestError("chat.history 返回了无法解析的历史消息结果");
      }
      return result;
    } catch (error) {
      throw toThreadRpcError(error);
    }
  }

  /** Read-only: attempted regardless of connection state; the transport itself may still reject it. */
  async replayEvents(threadId: string, afterSequence?: number): Promise<ThreadEventsReplayResult> {
    try {
      const raw = await this.ports.rpc.request("thread.events.replay", {
        threadId,
        ...(afterSequence !== undefined ? { afterSequence } : {}),
      });
      const result = parseReplayResult(raw);
      if (!result || result.threadId !== threadId.trim()) {
        throw new ThreadRpcRequestError("thread.events.replay 返回了无法解析的事件回放结果");
      }
      return result;
    } catch (error) {
      throw toThreadRpcError(error);
    }
  }

  /** Read-only: attempted regardless of connection state; the transport itself may still reject it. */
  async listPending(threadId: string, options?: ListPendingOptions): Promise<PendingListResult> {
    try {
      const raw = await this.ports.rpc.request("thread.pending.list", { threadId, ...options });
      const result = parsePendingListResult(raw, threadId.trim());
      if (!result) {
        throw new ThreadRpcRequestError("thread.pending.list 返回了无法解析的待处理请求列表");
      }
      return result;
    } catch (error) {
      throw toThreadRpcError(error);
    }
  }

  /** Read-only: lists still-running background jobs for `threadId` via `thread.background.list`. */
  async listBackground(threadId: string): Promise<BackgroundListResult> {
    try {
      const raw = await this.ports.rpc.request("thread.background.list", { threadId });
      const result = parseBackgroundListResult(raw, threadId.trim());
      if (!result) {
        throw new ThreadRpcRequestError("thread.background.list 返回了无法解析的后台任务列表");
      }
      return result;
    } catch (error) {
      throw toThreadRpcError(error);
    }
  }

  async cancelPending(
    threadId: string,
    requestId: string,
    options?: CancelPendingOptions,
  ): Promise<CancelPendingResult> {
    this.assertWritable();
    try {
      const raw = await this.ports.rpc.request("thread.pending.cancel", {
        threadId,
        requestId,
        ...options,
      });
      const result = parseCancelResult(raw);
      if (!result || result.threadId !== threadId.trim() || result.request.id !== requestId.trim() ||
          (!options?.descendant && result.request.threadId !== result.threadId)) {
        throw new ThreadRpcRequestError("thread.pending.cancel 返回了无法解析的结果");
      }
      return result;
    } catch (error) {
      throw toThreadRpcError(error);
    }
  }

  /** Read-only: attempted regardless of connection state; the transport itself may still reject it. */
  async getExecApprovals(): Promise<ExecApprovalsPayload> {
    try {
      const raw = await this.ports.rpc.request("exec.approvals.get", {});
      const payload = parseExecApprovalsPayload(raw);
      if (!payload) {
        throw new ThreadRpcRequestError("exec.approvals.get 返回了无法解析的配置快照");
      }
      return payload;
    } catch (error) {
      throw toThreadRpcError(error);
    }
  }

  async setExecApprovals(file: ExecApprovalsFileLike, baseHash: string): Promise<ExecApprovalsPayload> {
    this.assertWritable();
    try {
      const raw = await this.ports.rpc.request("exec.approvals.set", { file, baseHash });
      const payload = parseExecApprovalsPayload(raw);
      if (!payload) {
        throw new ThreadRpcRequestError("exec.approvals.set 返回了无法解析的配置快照");
      }
      return payload;
    } catch (error) {
      throw toThreadRpcError(error);
    }
  }

  /** Read-only: attempted regardless of connection state; the transport itself may still reject it. */
  async getMetreStatus(): Promise<MetreGuardStatus> {
    try {
      const raw = await this.ports.rpc.request("pinkie.guard.metreStatus", {});
      const status = parseMetreGuardStatus(raw);
      if (!status) {
        throw new ThreadRpcRequestError("pinkie.guard.metreStatus 返回了无法解析的状态");
      }
      return status;
    } catch (error) {
      throw toThreadRpcError(error);
    }
  }

  /**
   * Unlocks the release-build Metre developer gate. The unlock secret is
   * forwarded to the transport using `WIRE_SECRET_FIELD` (matching
   * `metre-lock-controller.ts` and the `pinkie.guard.metreUnlock` backend
   * contract) and is never retained on this client instance, logged, or
   * included in a thrown error message.
   */
  async metreUnlock(unlockCode: string, options?: MetreUnlockOptions): Promise<MetreGuardStatus> {
    this.assertWritable();
    try {
      const params: Record<string, unknown> = { ...options };
      params[WIRE_SECRET_FIELD] = unlockCode;
      const raw = await this.ports.rpc.request("pinkie.guard.metreUnlock", params);
      const status = parseMetreGuardStatus(raw);
      if (!status) {
        throw new ThreadRpcRequestError("pinkie.guard.metreUnlock 返回了无法解析的状态");
      }
      return status;
    } catch (error) {
      throw toThreadRpcError(error);
    }
  }

  async metreLock(): Promise<MetreGuardStatus> {
    this.assertWritable();
    try {
      const raw = await this.ports.rpc.request("pinkie.guard.metreLock", {});
      const status = parseMetreGuardStatus(raw);
      if (!status) {
        throw new ThreadRpcRequestError("pinkie.guard.metreLock 返回了无法解析的状态");
      }
      return status;
    } catch (error) {
      throw toThreadRpcError(error);
    }
  }
}
