/**
 * K8-2e: unified external agents-bridge coordinator and barrel.
 *
 * Re-exports the provider-adapter contract alongside the three local CLI/ACP
 * adapters (Claude Code, Codex, Antigravity) and projects their streams onto
 * the K8-1 thread-events / lifecycle / pending-requests / continuation stores.
 *
 * Invariants:
 *   - Never reads, stores, logs, or forwards login credentials or tokens.
 *   - Stopping a session or interrupting a turn cancels every open pending
 *     approval for that session (zero dangling approvals).
 *   - Background-work completion routes through `continuationTracker` so idle
 *     parent threads receive a replayable `continuation_wake` event.
 *   - Provider failures retain only sanitized `ClassifiedAdapterFailure`.
 */
import type { ContinuationWakeTracker } from "../continuation-wake.js";
import type { PendingRequestStore } from "../pending-requests.js";
import type { ThreadEventStore } from "../thread-events.js";
import {
  isValidTransition,
  type RunState,
  type TerminalEndState,
  type ThreadLifecycleTracker,
} from "../thread-lifecycle.js";
import {
  createAntigravityAdapter,
  type AntigravityAdapter,
  type AntigravityTransportOptions,
} from "./antigravity.js";
import { createClaudeAdapter, type ClaudeAdapter, type ClaudeAdapterOptions } from "./claude.js";
import { createCodexAdapter, type CodexAdapter, type CodexTransportOptions } from "./codex.js";
import {
  assertSessionRuntime,
  classifyAdapterFailure,
  type AdapterEvent,
  type AdapterEventStream,
  type RuntimePolicy,
  type SessionRuntime,
} from "./provider-adapter.js";

export * from "./provider-adapter.js";
export * from "./claude.js";
export * from "./codex.js";
export * from "./antigravity.js";

export const EXTERNAL_PROVIDERS = Object.freeze(["claude", "codex", "antigravity"] as const);
export type ExternalProviderName = (typeof EXTERNAL_PROVIDERS)[number];
export type ExternalProviderAdapter = ClaudeAdapter | CodexAdapter | AntigravityAdapter;
export type ExternalProviderAdapterOptions =
  | ClaudeAdapterOptions
  | CodexTransportOptions
  | AntigravityTransportOptions;

export function isExternalProvider(value: unknown): value is ExternalProviderName {
  return typeof value === "string" && (EXTERNAL_PROVIDERS as readonly string[]).includes(value);
}

export function createExternalProviderAdapter(
  provider: string,
  options?: ExternalProviderAdapterOptions,
): ExternalProviderAdapter {
  if (provider === "claude") {
    return createClaudeAdapter(options as ClaudeAdapterOptions | undefined);
  }
  if (provider === "codex") {
    return createCodexAdapter(options as CodexTransportOptions | undefined);
  }
  if (provider === "antigravity") {
    return createAntigravityAdapter(options as AntigravityTransportOptions | undefined);
  }
  throw new RangeError(`unsupported external provider: ${String(provider)}`);
}

export type ExternalSessionStatus = "open" | "closed";
export type ExternalSessionSnapshot = Readonly<{
  threadId: string;
  provider: ExternalProviderName;
  providerThreadId: string | null;
  status: ExternalSessionStatus;
  activeTurnId: string | null;
  parentThreadId?: string;
  title?: string;
  pendingRequestIds: readonly string[];
  backgroundJobIds: readonly string[];
  startedAt: number;
  closedAt: number | null;
}>;

export type StartExternalSessionParams = {
  threadId: string;
  provider: string;
  policy?: RuntimePolicy;
  model?: string | null;
  providerThreadId?: string;
  parentThreadId?: string;
  title?: string;
};

export type SendExternalTurnParams = {
  threadId: string;
  turnId: string;
  input: unknown;
  policy?: RuntimePolicy;
  model?: string | null;
};

export type RespondExternalApprovalParams = {
  threadId: string;
  requestId: string | number;
  decision?: string;
  optionId?: string;
  input?: unknown;
  result?: unknown;
  at?: number;
};

export type StopExternalSessionOptions = { reason?: string; at?: number };

export type AgentsBridgeOptions = {
  adapters?: Partial<Record<ExternalProviderName, ExternalProviderAdapter | SessionRuntime>>;
  threadEventStore: ThreadEventStore;
  lifecycleTracker?: ThreadLifecycleTracker;
  pendingRequestStore?: PendingRequestStore;
  continuationTracker?: ContinuationWakeTracker;
  /**
   * Optional K8-1 hook: registers a successfully started external thread with the
   * thread-events subsystem so board snapshots and child-request bubbling see it.
   */
  registerThread?: (input: {
    threadId: string;
    parentThreadId?: string;
    title?: string;
  }) => unknown;
  now?: () => number;
};

export type AgentsBridge = Readonly<{
  startSession(params: StartExternalSessionParams): Promise<ExternalSessionSnapshot>;
  sendTurn(params: SendExternalTurnParams): Promise<unknown>;
  stopSession(
    threadId: string,
    options?: StopExternalSessionOptions,
  ): Promise<ExternalSessionSnapshot>;
  respondApproval(params: RespondExternalApprovalParams): Promise<{
    threadId: string;
    requestId: string;
    decision: string;
  }>;
  getSession(threadId: string): ExternalSessionSnapshot | null;
  listSessions(): ExternalSessionSnapshot[];
  closeAll(): Promise<void>;
}>;

type ApprovalOption = { optionId?: string; kind?: string; name?: string };
type ManagedSession = {
  threadId: string;
  provider: ExternalProviderName;
  providerThreadId: string | null;
  status: ExternalSessionStatus;
  activeTurnId: string | null;
  parentThreadId?: string;
  title?: string;
  pendingRequestIds: Set<string>;
  backgroundJobIds: Set<string>;
  startedAt: number;
  closedAt: number | null;
};
type TrackedApproval = {
  pendingId: string;
  rawRequestId: string | number;
  threadId: string;
  provider: ExternalProviderName;
  options: ApprovalOption[];
};

// K8-0: only redact actual credential field names. A bare /token/i used to
// silently strip token-usage counters (tokenUsage / turnTokenUsage /
// inputTokens / outputTokens / tokensUsed / tokenCount …), so token matches
// only real credential spellings (token, accessToken, refreshToken, idToken,
// bearerToken, sessionToken, tokenValue, …) and the usage counters stay.
const CREDENTIAL_TOKEN_KEY =
  /(?:^|_|-)(?:access|refresh|id|api|auth|bearer|session|private|secret)?_?tokens?(?:_?value)?$|(?:^|_)token(?:_value)?$/i;
const SENSITIVE_KEY = /secret|password|passwd|credential|api[_-]?key|authorization|cookie|bearer/i;
const isSensitiveKey = (key: string): boolean =>
  SENSITIVE_KEY.test(key) || CREDENTIAL_TOKEN_KEY.test(key);
const ALLOW_SET = new Set(["allow", "accept", "accepted", "approve", "approved", "yes"]);

function requireNonEmpty(value: unknown, label: string): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new TypeError(`${label} must be a non-empty string`);
  }
  return value.trim();
}

// These provider usage counters are numbers, not credentials, even though their
// snake_case names end in `_tokens`. Do not exempt string values with these names.
const NUMERIC_TOKEN_USAGE_KEYS = new Set([
  "input_tokens",
  "output_tokens",
  "total_tokens",
  "cached_input_tokens",
  "cache_read_input_tokens",
  "cache_creation_input_tokens",
  "reasoning_output_tokens",
]);

function shouldRedactField(key: string, value: unknown): boolean {
  if (typeof value === "number" && Number.isFinite(value) && NUMERIC_TOKEN_USAGE_KEYS.has(key)) {
    return false;
  }
  // "secretary" is an ordinary word, not the credential field "secret".
  // Still inspect the rest of the name, e.g. secretaryPassword or secretary_token.
  return isSensitiveKey(key.replace(/secretary/gi, ""));
}

// Adapter events are JSON-shaped; clone before removing sensitive fields so the
// provider's own event and approval data are never mutated. Use a work list to
// avoid overflowing the call stack on deeply nested, otherwise valid JSON.
function sanitizeNested(value: unknown, seen: WeakMap<object, unknown>): unknown {
  const pending: Array<{
    source: Record<string, unknown> | unknown[];
    target: Record<string, unknown> | unknown[];
  }> = [];
  const clone = (source: unknown): unknown => {
    if (source === null || typeof source !== "object") {
      return source;
    }
    if (seen.has(source)) {
      return seen.get(source);
    }
    let target: Record<string, unknown> | unknown[];
    if (Array.isArray(source)) {
      target = [];
    } else {
      const prototype = Object.getPrototypeOf(source);
      if (prototype !== Object.prototype && prototype !== null) {
        return source;
      }
      target = Object.create(prototype) as Record<string, unknown>;
    }
    seen.set(source, target);
    pending.push({ source: source as Record<string, unknown> | unknown[], target });
    return target;
  };

  const clean = clone(value);
  while (pending.length > 0) {
    const { source, target } = pending.pop()!;
    if (Array.isArray(source)) {
      for (const entry of source) {
        (target as unknown[]).push(clone(entry));
      }
    } else {
      for (const [key, child] of Object.entries(source)) {
        if (!shouldRedactField(key, child)) {
          Object.defineProperty(target, key, {
            value: clone(child),
            enumerable: true,
            configurable: true,
            writable: true,
          });
        }
      }
    }
  }
  return clean;
}

function sanitizeFields(event: AdapterEvent): Record<string, unknown> {
  const clean: Record<string, unknown> = {};
  const seen = new WeakMap<object, unknown>();
  for (const [key, value] of Object.entries(event)) {
    if (key !== "kind" && key !== "threadId" && !shouldRedactField(key, value)) {
      Object.defineProperty(clean, key, {
        value: sanitizeNested(value, seen),
        enumerable: true,
        configurable: true,
        writable: true,
      });
    }
  }
  return clean;
}

// ACP emits content blocks; the stream also carries plain text deltas from CLI providers.
function extractMessageText(content: unknown): string {
  const blocks: unknown[] = Array.isArray(content) ? content : [content];
  return blocks
    .map((block) => {
      if (typeof block === "string") {
        return block;
      }
      if (!block || typeof block !== "object") {
        return "";
      }
      const { text, thinking } = block as { text?: unknown; thinking?: unknown };
      return typeof text === "string" ? text : typeof thinking === "string" ? thinking : "";
    })
    .join("");
}

function resolveStream(runtime: SessionRuntime): AdapterEventStream {
  return typeof runtime.events === "function" ? runtime.events() : runtime.events;
}

function pickAgyOption(
  decision: string | undefined,
  options: readonly ApprovalOption[],
): string | null {
  const wantAllow = decision === undefined || ALLOW_SET.has(decision.toLowerCase());
  // A decision on this request is not a persistent permission. Never fall
  // back to the first option (which may grant the opposite decision).
  const kind = wantAllow ? "allow_once" : "reject_once";
  const match = options.find((option) => option.kind === kind && option.optionId);
  if (!match?.optionId) {
    if (!wantAllow) {
      return null;
    } // ACP cancellation denies without granting an ongoing rule.
    throw new RangeError(`approval has no ${kind} option`);
  }
  return match.optionId;
}

function snapshotOf(s: ManagedSession): ExternalSessionSnapshot {
  return Object.freeze({
    threadId: s.threadId,
    provider: s.provider,
    providerThreadId: s.providerThreadId,
    status: s.status,
    activeTurnId: s.activeTurnId,
    ...(s.parentThreadId !== undefined ? { parentThreadId: s.parentThreadId } : {}),
    ...(s.title !== undefined ? { title: s.title } : {}),
    pendingRequestIds: Object.freeze([...s.pendingRequestIds]),
    backgroundJobIds: Object.freeze([...s.backgroundJobIds]),
    startedAt: s.startedAt,
    closedAt: s.closedAt,
  });
}

export function createAgentsBridge(options: AgentsBridgeOptions): AgentsBridge {
  if (!options || typeof options.threadEventStore?.append !== "function") {
    throw new TypeError("threadEventStore with append() is required");
  }
  const {
    adapters: supplied = {},
    threadEventStore,
    lifecycleTracker,
    pendingRequestStore,
    continuationTracker,
    registerThread,
    now = () => Date.now(),
  } = options;

  const adapters = new Map<ExternalProviderName, SessionRuntime>();
  const pumps = new Map<ExternalProviderName, Promise<void>>();
  const sessions = new Map<string, ManagedSession>();
  const approvals = new Map<string, TrackedApproval>();
  const rawIndex = new Map<string, string>();
  let closed = false;

  for (const [provider, adapter] of Object.entries(supplied)) {
    if (!adapter) {
      continue;
    }
    if (!isExternalProvider(provider)) {
      throw new RangeError(`unsupported external provider: ${provider}`);
    }
    adapters.set(provider, assertSessionRuntime(adapter));
  }

  const keyFor = (p: ExternalProviderName, t: string, raw: string | number) =>
    `${p}:${t}:${String(raw)}`;

  function advanceLifecycle(threadId: string, next: RunState, detail?: unknown): void {
    if (!lifecycleTracker) {
      return;
    }
    const cur = lifecycleTracker.getState(threadId).state;
    if (cur === next) {
      return;
    }
    if (next === "running" && (cur === "completed" || cur === "failed" || cur === "aborted")) {
      lifecycleTracker.markQueued(threadId, detail);
    }
    const latest = lifecycleTracker.getState(threadId).state;
    if (!isValidTransition(latest, next)) {
      return;
    }
    if (next === "running") {
      lifecycleTracker.markRunning(threadId);
    } else if (next === "waiting") {
      lifecycleTracker.markWaiting(threadId, detail);
    } else if (next === "interrupted") {
      lifecycleTracker.markInterrupted(threadId, detail);
    } else if (next === "queued") {
      lifecycleTracker.markQueued(threadId, detail);
    } else if (next === "completed" || next === "failed" || next === "aborted") {
      lifecycleTracker.markEnded(threadId, next as TerminalEndState, detail);
    }
  }

  function cancelPendingForSession(session: ManagedSession, at: number): string[] {
    const cancelled: string[] = [];
    const pendingIdsAtCancellation = Array.from(session.pendingRequestIds);
    for (const pendingId of pendingIdsAtCancellation) {
      session.pendingRequestIds.delete(pendingId);
      const tracked = approvals.get(pendingId);
      if (tracked) {
        approvals.delete(pendingId);
        rawIndex.delete(keyFor(tracked.provider, tracked.threadId, tracked.rawRequestId));
      }
      if (pendingRequestStore?.get(pendingId)?.state === "pending") {
        pendingRequestStore.cancel(pendingId, { at });
        cancelled.push(pendingId);
      }
    }
    return cancelled;
  }

  function projectEvent(provider: ExternalProviderName, event: AdapterEvent): void {
    const threadId = typeof event.threadId === "string" ? event.threadId : "";
    if (!threadId) {
      return;
    }
    const session = sessions.get(threadId);
    const ts = now();
    const fields = sanitizeFields(event);

    if (event.kind === "message.updated") {
      if (typeof fields.thinking === "string" || fields.role === "reasoning") {
        const text =
          typeof fields.thinking === "string"
            ? fields.thinking
            : extractMessageText(fields.text) ||
              extractMessageText(fields.content) ||
              extractMessageText(fields.delta);
        threadEventStore.append(
          threadId,
          "agent_thinking",
          { provider, ...fields, text },
          { at: ts },
        );
        return;
      }
      const contentText =
        typeof fields.text !== "string" && typeof fields.delta !== "string"
          ? extractMessageText(fields.content)
          : "";
      threadEventStore.append(
        threadId,
        "assistant_message",
        { provider, ...fields, ...(contentText ? { text: contentText } : {}) },
        { at: ts },
      );
      return;
    }
    if (event.kind === "turn_item.updated") {
      threadEventStore.append(threadId, "tool_call", { provider, ...fields }, { at: ts });
      return;
    }
    if (event.kind === "runtime_request.updated") {
      const rawId = event.requestId as string | number | undefined;
      if (rawId === undefined || rawId === null) {
        return;
      }
      const rk = keyFor(provider, threadId, rawId);
      const pendingId = rawIndex.get(rk) ?? rk;
      const status = String(event.status ?? "");
      if (status === "pending") {
        const opts = Array.isArray(fields.options) ? (fields.options as ApprovalOption[]) : [];
        approvals.set(pendingId, {
          pendingId,
          rawRequestId: rawId,
          threadId,
          provider,
          options: opts,
        });
        rawIndex.set(rk, pendingId);
        session?.pendingRequestIds.add(pendingId);
        if (pendingRequestStore && !pendingRequestStore.get(pendingId)) {
          pendingRequestStore.registerPending({
            id: pendingId,
            threadId,
            source: event.tool || event.toolCall ? "exec_approval" : "session_action_approval",
            at: ts,
            payload: {
              provider,
              requestId: rawId,
              ...(fields.turnId !== undefined ? { turnId: fields.turnId } : {}),
              ...(fields.tool !== undefined ? { tool: fields.tool } : {}),
              ...(fields.toolCall !== undefined ? { toolCall: fields.toolCall } : {}),
              ...(opts.length > 0 ? { options: opts } : {}),
            },
          });
        }
        advanceLifecycle(threadId, "waiting", { provider, requestId: pendingId });
        threadEventStore.append(
          threadId,
          "approval_request",
          { ...fields, provider, requestId: pendingId, rawRequestId: rawId, status: "pending" },
          { at: ts },
        );
        return;
      }
      session?.pendingRequestIds.delete(pendingId);
      approvals.delete(pendingId);
      rawIndex.delete(rk);
      if (pendingRequestStore?.get(pendingId)?.state === "pending") {
        if (status === "completed") {
          pendingRequestStore.resolve(pendingId, {
            resolution: { decision: fields.decision ?? "completed" },
            at: ts,
          });
        } else {
          pendingRequestStore.cancel(pendingId, { at: ts });
        }
      }
      threadEventStore.append(
        threadId,
        "approval_request",
        {
          ...fields,
          provider,
          requestId: pendingId,
          rawRequestId: rawId,
          status: status || "completed",
        },
        { at: ts },
      );
      return;
    }
    if (event.kind === "background_work.updated") {
      const jobId = String(event.id ?? event.toolCallId ?? "");
      const status = String(event.status ?? "");
      if (jobId) {
        const wakeId = session?.parentThreadId ?? threadId;
        if (status === "running" || status === "in_progress" || status === "pending") {
          session?.backgroundJobIds.add(jobId);
          continuationTracker?.registerBackgroundWork(wakeId, jobId, {
            provider,
            threadId,
            status,
          });
        } else if (status === "cancelled" || status === "interrupted") {
          session?.backgroundJobIds.delete(jobId);
          continuationTracker?.cancelBackgroundWork(wakeId, jobId, { provider, threadId, status });
        } else if (status === "completed" || status === "done" || status === "failed") {
          session?.backgroundJobIds.delete(jobId);
          continuationTracker?.markBackgroundWorkDone(wakeId, jobId, {
            provider,
            threadId,
            status,
          });
        }
      }
      threadEventStore.append(
        threadId,
        "background_work",
        { provider, ...(jobId ? { jobId } : {}), ...fields },
        { at: ts },
      );
      return;
    }
    if (event.kind === "provider_turn.updated") {
      if (event.status === "running") {
        advanceLifecycle(threadId, "running", { provider });
        continuationTracker?.markThreadActive(threadId);
      }
      threadEventStore.append(threadId, event.kind, { provider, ...fields }, { at: ts });
      return;
    }
    if (event.kind === "turn.terminal") {
      if (session) {
        session.activeTurnId = null;
      }
      const status = String(event.status ?? "");
      const usage = fields.usage !== undefined ? { usage: fields.usage } : {};
      if (status === "completed") {
        threadEventStore.append(
          threadId,
          "turn_completed",
          {
            provider,
            turnId: event.turnId,
            status,
            threadDisposition: event.threadDisposition,
            ...usage,
          },
          { at: ts },
        );
        advanceLifecycle(threadId, "completed", { provider, turnId: event.turnId });
      } else if (status === "failed") {
        const failure = fields.failure ?? classifyAdapterFailure(event);
        threadEventStore.append(
          threadId,
          "turn_failed",
          {
            provider,
            turnId: event.turnId,
            status,
            threadDisposition: event.threadDisposition,
            ...usage,
            failure,
            ...(fields.retry !== undefined ? { retry: fields.retry } : {}),
          },
          { at: ts },
        );
        advanceLifecycle(threadId, "failed", { provider, turnId: event.turnId, failure });
      } else {
        if (session) {
          cancelPendingForSession(session, ts);
        }
        threadEventStore.append(
          threadId,
          "turn_failed",
          {
            provider,
            turnId: event.turnId,
            status: status || "interrupted",
            threadDisposition: event.threadDisposition,
            ...usage,
          },
          { at: ts },
        );
        advanceLifecycle(threadId, "interrupted", { provider, turnId: event.turnId, status });
      }
      continuationTracker?.markThreadIdle(threadId);
      return;
    }
    if (
      (event.kind === "provider_thread.updated" || event.kind === "provider_session.updated") &&
      session &&
      typeof event.providerThreadId === "string"
    ) {
      session.providerThreadId = event.providerThreadId;
    }
    threadEventStore.append(threadId, event.kind, { provider, ...fields }, { at: ts });
  }

  function ensureAdapter(provider: ExternalProviderName): SessionRuntime {
    let runtime = adapters.get(provider);
    if (!runtime) {
      runtime = assertSessionRuntime(createExternalProviderAdapter(provider));
      adapters.set(provider, runtime);
    }
    if (!pumps.has(provider)) {
      const stream = resolveStream(runtime);
      const pump = (async () => {
        try {
          for await (const event of stream) {
            try {
              projectEvent(provider, event);
            } catch {
              // One malformed event must never kill the provider event pump.
            }
          }
        } catch {
          // Stream teardown on adapter close is expected.
        }
      })();
      pumps.set(provider, pump);
    }
    return runtime;
  }

  async function startSession(
    params: StartExternalSessionParams,
  ): Promise<ExternalSessionSnapshot> {
    if (closed) {
      throw new Error("agents-bridge is closed");
    }
    const threadId = requireNonEmpty(params?.threadId, "threadId");
    if (!isExternalProvider(params?.provider)) {
      throw new RangeError(`unsupported external provider: ${String(params?.provider)}`);
    }
    const existing = sessions.get(threadId);
    if (existing && existing.status === "open") {
      if (existing.provider !== params.provider) {
        throw new RangeError(`thread ${threadId} already has an open ${existing.provider} session`);
      }
      return snapshotOf(existing);
    }
    const runtime = ensureAdapter(params.provider);
    const requestedProviderThreadId =
      typeof params.providerThreadId === "string" ? params.providerThreadId.trim() : "";
    const session: ManagedSession = {
      threadId,
      provider: params.provider,
      providerThreadId: null,
      status: "open",
      activeTurnId: null,
      ...(params.parentThreadId !== undefined ? { parentThreadId: params.parentThreadId } : {}),
      ...(params.title !== undefined ? { title: params.title } : {}),
      pendingRequestIds: new Set(),
      backgroundJobIds: new Set(),
      startedAt: now(),
      closedAt: null,
    };
    sessions.set(threadId, session);
    try {
      const ensured = (await (requestedProviderThreadId
        ? runtime.resumeThread({
            threadId,
            providerThreadId: requestedProviderThreadId,
            policy: params.policy ?? {},
            ...(params.model !== undefined ? { model: params.model } : {}),
          })
        : runtime.ensureThread({
            threadId,
            policy: params.policy ?? {},
            ...(params.model !== undefined ? { model: params.model } : {}),
          }))) as { providerThreadId?: string | null; thread?: { id?: string | null } } | undefined;
      // Register only after thread start succeeds: a failed start must not leave a
      // ghost thread visible to the board or to child-request approval bubbling.
      const parentThreadId =
        typeof params.parentThreadId === "string" ? params.parentThreadId.trim() : "";
      const title = typeof params.title === "string" ? params.title.trim() : "";
      registerThread?.({
        threadId,
        ...(parentThreadId && parentThreadId !== threadId ? { parentThreadId } : {}),
        ...(title ? { title } : {}),
      });
      const providerThreadId = [ensured?.providerThreadId, ensured?.thread?.id]
        .map((value) => (typeof value === "string" ? value.trim() : ""))
        .find((value) => value.length > 0);
      if (providerThreadId) {
        session.providerThreadId = providerThreadId;
      } else if (requestedProviderThreadId) {
        session.providerThreadId = requestedProviderThreadId;
      }
      return snapshotOf(session);
    } catch (error) {
      sessions.delete(threadId);
      throw error;
    }
  }

  async function sendTurn(params: SendExternalTurnParams): Promise<unknown> {
    const threadId = requireNonEmpty(params?.threadId, "threadId");
    const turnId = requireNonEmpty(params?.turnId, "turnId");
    const session = sessions.get(threadId);
    if (!session || session.status !== "open") {
      throw new RangeError(`no open external session for thread ${threadId}`);
    }
    const runtime = ensureAdapter(session.provider);
    session.activeTurnId = turnId;
    advanceLifecycle(threadId, "running", { provider: session.provider, turnId });
    continuationTracker?.markThreadActive(threadId);
    try {
      return await runtime.startTurn({
        threadId,
        turnId,
        input: params.input,
        ...(params.policy !== undefined ? { policy: params.policy } : {}),
        ...(params.model !== undefined ? { model: params.model } : {}),
      });
    } catch (error) {
      session.activeTurnId = null;
      continuationTracker?.markThreadIdle(threadId);
      throw error;
    }
  }

  async function respondApproval(params: RespondExternalApprovalParams) {
    const threadId = requireNonEmpty(params?.threadId, "threadId");
    const session = sessions.get(threadId);
    if (!session) {
      throw new RangeError(`unknown external session for thread ${threadId}`);
    }
    if (
      params?.requestId === undefined ||
      params?.requestId === null ||
      String(params.requestId) === ""
    ) {
      throw new TypeError("requestId is required");
    }
    const lookupId =
      approvals.get(String(params.requestId))?.pendingId ??
      rawIndex.get(keyFor(session.provider, threadId, params.requestId));
    const tracked = lookupId ? approvals.get(lookupId) : undefined;
    if (!tracked || tracked.threadId !== threadId) {
      throw new RangeError(
        `approval ${String(params.requestId)} is not pending on thread ${threadId}`,
      );
    }
    const runtime = ensureAdapter(session.provider);
    const ts = params.at ?? now();
    let effective = params.decision ?? params.optionId ?? "allow";
    if (session.provider === "antigravity") {
      const optionId = params.optionId ?? pickAgyOption(params.decision, tracked.options);
      if (params.optionId && params.decision) {
        const kind = tracked.options.find((option) => option.optionId === params.optionId)?.kind;
        const wantAllow = ALLOW_SET.has(params.decision.toLowerCase());
        if (
          !(wantAllow ? ["allow_once", "allow_always"] : ["reject_once", "reject_always"]).includes(
            kind ?? "",
          )
        ) {
          throw new RangeError("ACP option conflicts with the requested decision");
        }
      }
      effective = params.decision ?? optionId ?? "deny";
      await runtime.respondToRuntimeRequest({
        requestId: tracked.rawRequestId,
        ...(optionId === null ? { cancelled: true } : { optionId }),
      });
    } else if (session.provider === "claude") {
      await runtime.respondToRuntimeRequest({
        threadId,
        requestId: String(tracked.rawRequestId),
        decision: params.decision ?? "allow",
        ...(params.input !== undefined ? { input: params.input } : {}),
      });
    } else {
      await runtime.respondToRuntimeRequest({
        requestId: tracked.rawRequestId,
        decision: params.decision ?? "accept",
        ...(params.result !== undefined ? { result: params.result } : {}),
      });
    }
    session.pendingRequestIds.delete(tracked.pendingId);
    approvals.delete(tracked.pendingId);
    rawIndex.delete(keyFor(tracked.provider, tracked.threadId, tracked.rawRequestId));
    if (pendingRequestStore?.get(tracked.pendingId)?.state === "pending") {
      pendingRequestStore.resolve(tracked.pendingId, {
        resolution: {
          decision: effective,
          ...(params.optionId !== undefined ? { optionId: params.optionId } : {}),
        },
        at: ts,
      });
    }
    if (session.activeTurnId && session.pendingRequestIds.size === 0) {
      advanceLifecycle(threadId, "running", { provider: session.provider });
    }
    return { threadId, requestId: tracked.pendingId, decision: effective };
  }

  async function stopSession(threadId: string, opts: StopExternalSessionOptions = {}) {
    const id = requireNonEmpty(threadId, "threadId");
    const session = sessions.get(id);
    if (!session) {
      throw new RangeError(`unknown external session for thread ${id}`);
    }
    if (session.status === "closed") {
      return snapshotOf(session);
    }
    const reason = opts.reason ?? "session_stopped";
    const ts = opts.at ?? now();
    const runtime = adapters.get(session.provider);
    if (session.activeTurnId && runtime) {
      try {
        await runtime.interruptTurn({ threadId: id, turnId: session.activeTurnId });
      } catch {
        // best-effort teardown
      }
    }
    const cancelledPendingIds = cancelPendingForSession(session, ts);
    if (session.backgroundJobIds.size > 0) {
      const wakeId = session.parentThreadId ?? id;
      const jobIdsAtStop = Array.from(session.backgroundJobIds);
      for (const jobId of jobIdsAtStop) {
        session.backgroundJobIds.delete(jobId);
        continuationTracker?.cancelBackgroundWork(wakeId, jobId, {
          provider: session.provider,
          threadId: id,
          reason,
        });
      }
    }
    if (runtime?.unloadThread) {
      try {
        await runtime.unloadThread({ threadId: id });
      } catch {
        // optional hook
      }
    }
    session.status = "closed";
    session.activeTurnId = null;
    session.closedAt = ts;
    advanceLifecycle(id, "interrupted", { provider: session.provider, reason });
    continuationTracker?.markThreadIdle(id);
    threadEventStore.append(
      id,
      "session_closed",
      { provider: session.provider, reason, cancelledPendingIds },
      { at: ts },
    );
    return snapshotOf(session);
  }

  async function closeAll(): Promise<void> {
    closed = true;
    const sessionsAtClose = Array.from(sessions.values());
    for (const session of sessionsAtClose) {
      if (session.status === "open") {
        await stopSession(session.threadId, { reason: "bridge_closed" });
      }
    }
    for (const runtime of adapters.values()) {
      try {
        (runtime as SessionRuntime & { close?: () => void }).close?.();
      } catch {
        // ignore close failures
      }
    }
    const pumpsAtDrain = Array.from(pumps.values());
    await Promise.allSettled(pumpsAtDrain);
    pumps.clear();
  }

  return Object.freeze({
    startSession,
    sendTurn,
    stopSession,
    respondApproval,
    getSession: (threadId: string) => {
      const session = sessions.get(threadId);
      return session ? snapshotOf(session) : null;
    },
    listSessions: () => [...sessions.values()].map(snapshotOf),
    closeAll,
  });
}
