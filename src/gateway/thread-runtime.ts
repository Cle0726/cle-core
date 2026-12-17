/**
 * Thread runtime coordinator for K8-1 -- wires thread-events, the thread lifecycle tracker,
 * the pending-request store and the gateway's approval/question streams together.
 *
 * Background: briefs/cle-core-1120/T3-PORT-PLAN.md section 3 and METRE-NEXT.md section 3
 * (the `thread-events` common component). This is a 1:1 behavioural port of the verified
 * thread-runtime from services/mode-architecture, rewritten as a typed module with no new
 * npm dependencies and no third-party assets. It exposes two gateway RPC methods
 * (`pinkie.thread.pending`, `pinkie.thread.events`) and subscribes to the agent lifecycle
 * hooks to keep the event log, lifecycle state and pending requests in sync.
 *
 * The only helpers pulled in from the source module are `messageText` / `isInternalMessage`
 * (from session-titles) and `parseAskToolResult` (from ask); those tiny pure helpers are
 * inlined here so this module stays self-contained within the four new files.
 */
import type { ThreadEventEnvelope, ThreadEventStore } from "./thread-events.js";
import type { RunState, ThreadLifecycleTracker } from "./thread-lifecycle.js";

// --- Inlined helpers (from session-titles + ask) -----------------------------------------

const INTERNAL_MESSAGE_PREFIXES: readonly string[] = Object.freeze([
  "[pinkie-watchdog]",
  "[pinkie-tier-control]",
  "[pinkie-tier]",
  "[pinkie-integrity]",
  "[pinkie-marathon]",
  "[pinkie-session-wake]",
  "[pinkie-session-message]",
  "[System]",
  "Your previous turn was interrupted by a gateway restart",
  "【自动续接保护】",
  "【压缩续工恢复】",
  "【全局交付真实性门禁】",
  "【档位控制器】",
  "A background task completed.",
  "Continue the OpenClaw runtime event",
  "Before accepting the previous final answer, apply this revision request",
  "[Internal task completion event]",
  "Pre-compaction memory flush",
  "Read HEARTBEAT.md if it exists",
  "<<<BEGIN_OPENCLAW_INTERNAL_CONTEXT>>>",
  "⁣",
]);

export function messageText(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }
  if (Array.isArray(value)) {
    return value
      .map((part) =>
        typeof part === "string"
          ? part
          : ["text", "input_text", "output_text"].includes(part?.type)
            ? part.text || part.content || ""
            : "",
      )
      .join("\n");
  }
  if (value && typeof value === "object") {
    const record = value as { content?: unknown; text?: unknown; message?: unknown };
    return messageText(record.content ?? record.text ?? record.message ?? "");
  }
  return "";
}

function stripEnvelope(value: string): string {
  return value
    .replace(
      /^(?:\s*(?:Conversation info|Sender|Chat history|Replied message|Forwarded message)(?: \(untrusted metadata\))?:\s*\n[ \t]*```[^\n]*\n[\s\S]*?^\s*```[ \t]*(?:\n|$))+/gim,
      "",
    )
    .replace(/\[(?:message_id|media attached|timestamp|sender_id):[^\]\r\n]*\]/giu, "")
    .replace(
      /^[ \t]*(?:\[(?:(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)\s+)?\d{4}-\d{2}-\d{2}[^\]\n]*\][ \t]*)+/gim,
      "",
    )
    .replace(/^[ \t]*(?:ou|on|oc|wxid|wm|cid|ding|dt)_[\w-]+\s*[:：][ \t]*/gim, "")
    .replace(/^\s*【来自关联会话的消息】\s*/u, "");
}

export function isInternalMessage(value: unknown): boolean {
  const text = stripEnvelope(messageText(value)).trimStart();
  return INTERNAL_MESSAGE_PREFIXES.some((prefix) =>
    text.toLowerCase().startsWith(prefix.toLowerCase()),
  );
}

const ASK_MARKER = "[[PINKIE_ASK_V1]]";

export type ParsedAskRecord = {
  id?: unknown;
  question: string;
  options: unknown[];
  [key: string]: unknown;
};

/** Parse a stored ask_user tool result back into its question card. */
export function parseAskToolResult(text: unknown): ParsedAskRecord | null {
  const value = String(text || "");
  const start = value.indexOf(ASK_MARKER);
  if (start < 0) {
    return null;
  }
  const body = value.slice(start + ASK_MARKER.length).split("\n")[0];
  try {
    const record = JSON.parse(body) as unknown;
    if (
      record &&
      typeof record === "object" &&
      typeof (record as { question?: unknown }).question === "string" &&
      Array.isArray((record as { options?: unknown }).options)
    ) {
      return record as ParsedAskRecord;
    }
    return null;
  } catch {
    return null;
  }
}

// --- Public types ------------------------------------------------------------------------

export type ThreadRuntimeEvent = {
  sessionKey?: unknown;
  error?: unknown;
  success?: unknown;
  toolName?: unknown;
  name?: unknown;
  isError?: unknown;
  result?: { isError?: unknown; details?: { id?: unknown } | null } | null;
  params?: unknown;
  toolCallId?: unknown;
  content?: unknown;
  body?: unknown;
  prompt?: unknown;
  provenance?: { kind?: unknown } | null;
  [key: string]: unknown;
};

export type ThreadRuntimeContext = {
  sessionKey?: unknown;
  toolCallId?: unknown;
  [key: string]: unknown;
};

export type RuntimeEventFrame = {
  event?: string;
  payload?: unknown;
  [key: string]: unknown;
};

export type PendingRequestState = "pending" | "resolved" | "expired" | "cancelled";

export type PendingRequestRecord = {
  id: string;
  threadId: string;
  source: string;
  state: string;
  createdAt: number;
  expiresAt: number | null;
  payload: unknown;
  resolvedAt: number | null;
  resolution: unknown;
};

export type RegisterPendingParams = {
  id: string;
  threadId: string;
  source: string;
  at?: unknown;
  expiresAt?: unknown;
  payload?: unknown;
  commandId?: unknown;
};

/** Structural contract matching thread-events-backed pending-request stores. */
export type PendingRequestStore = {
  registerPending: (params: RegisterPendingParams) => unknown;
  resolve: (id: string, opts?: { resolution?: unknown; at?: unknown }) => unknown;
  cancel: (id: string, opts?: { at?: unknown }) => unknown;
  sweepExpired: (at?: unknown) => unknown;
  listPending: (threadId: string, at?: unknown) => PendingRequestRecord[];
  get: (id: string) => PendingRequestRecord | null | undefined;
};

export type ThreadRuntimeClient = {
  start: () => void;
  stop: () => void;
  request: (method: string, params: Record<string, unknown>) => Promise<unknown>;
};

export type ThreadRuntimeSdk = {
  createOperatorApprovalsGatewayClient?: (
    opts: Record<string, unknown>,
  ) => Promise<ThreadRuntimeClient>;
};

export type ThreadRuntimeAccess = {
  rpc: (method: string, params: Record<string, unknown>) => Promise<unknown>;
  sdk: (name: string) => Promise<ThreadRuntimeSdk | null | undefined>;
};

export type ThreadRuntimeLock = {
  assertSessionAllowed?: (sessionKey: string) => void;
};

export type ThreadRuntimeChildRequests = {
  onRequest?: (record: PendingRequestRecord | null | undefined) => void;
};

export type ThreadSessionCard = {
  id?: unknown;
  state?: unknown;
  createdAt?: unknown;
  expiresAt?: unknown;
};

export type RespondFn = (
  ok: boolean,
  value?: unknown,
  error?: { code: string; message: string },
) => void;

export type ThreadRuntimeHookName =
  | "gateway_start"
  | "gateway_stop"
  | "before_agent_run"
  | "agent_end"
  | "after_tool_call"
  | "message_received";

export type ThreadRuntimeApi = {
  on?: (name: ThreadRuntimeHookName, handler: (...args: unknown[]) => unknown) => void;
  registerGatewayMethod: (
    name: string,
    handler: (opts: {
      params?: Record<string, unknown>;
      respond: RespondFn;
    }) => Promise<void> | void,
    opts?: { scope?: string },
  ) => void;
  logger?: { warn?: (message: string) => void };
};

export type RegisterThreadRuntimeOptions = {
  events: ThreadEventStore;
  lifecycle: ThreadLifecycleTracker;
  pending: PendingRequestStore;
  access: ThreadRuntimeAccess;
  config: () => unknown;
  lock?: ThreadRuntimeLock | null;
  resolveParent?: (threadId: string) => string;
  childRequests?: ThreadRuntimeChildRequests | null;
};

export type ThreadSessionCardsProvider = (threadId: string) => ThreadSessionCard[];

// K8-1 alignment: one normalized session-changeover event replaces three trigger
// sources (compaction / midnight rollover / new session), mirroring super-pinkie
// services/mode-architecture/session-replacement.mjs.
export type SessionReplacementSource = "compaction" | "midnight_rollover" | "new_session";
export type SessionReplacementInput = {
  source?: unknown;
  threadId?: unknown;
  previousSessionKey?: unknown;
  newSessionKey?: unknown;
};
export type SessionReplacementRecord = {
  reason: SessionReplacementSource;
  threadId: string;
  previousSessionKey: string;
  newSessionKey: string;
};

const SESSION_REPLACEMENT_SOURCES: readonly SessionReplacementSource[] = [
  "compaction",
  "midnight_rollover",
  "new_session",
];

/** Normalize one changeover notification; null means a no-op self-transition. */
export function classifySessionReplacement(
  input: SessionReplacementInput = {},
): SessionReplacementRecord | null {
  const { source, threadId, previousSessionKey, newSessionKey } = input;
  if (!SESSION_REPLACEMENT_SOURCES.includes(source as SessionReplacementSource)) {
    throw new TypeError(
      `source must be one of ${SESSION_REPLACEMENT_SOURCES.join(" / ")}, got ${String(source)}`,
    );
  }
  for (const [value, label] of [
    [threadId, "threadId"],
    [previousSessionKey, "previousSessionKey"],
    [newSessionKey, "newSessionKey"],
  ] as const) {
    if (typeof value !== "string" || value.length === 0) {
      throw new TypeError(`${label} must be a non-empty string`);
    }
  }
  if (previousSessionKey === newSessionKey) {
    return null;
  }
  return Object.freeze({
    reason: source as SessionReplacementSource,
    threadId: threadId as string,
    previousSessionKey: previousSessionKey as string,
    newSessionKey: newSessionKey as string,
  });
}

export type SessionReplacementTracker = {
  notifyCompaction: (raw: Omit<SessionReplacementInput, "source">) => ThreadEventEnvelope | null;
  notifyMidnightRollover: (
    raw: Omit<SessionReplacementInput, "source">,
  ) => ThreadEventEnvelope | null;
  notifyNewSession: (raw: Omit<SessionReplacementInput, "source">) => ThreadEventEnvelope | null;
  notifySessionReplacement: (raw: SessionReplacementInput) => ThreadEventEnvelope | null;
  resetDedupe: (threadId?: string) => void;
};

/**
 * Per-thread dedupe/attach layer over the thread-event store. Only an exact
 * repeat of the last emitted tuple is suppressed; a new reason or a new
 * destination session always emits. No timers, observers or globals.
 */
export function createSessionReplacementTracker(
  store: Pick<ThreadEventStore, "appendSessionReplaced">,
): SessionReplacementTracker {
  const lastKeyByThread = new Map<string, string>();
  const keyOf = (record: SessionReplacementRecord) =>
    [record.threadId, record.reason, record.previousSessionKey, record.newSessionKey].join(
      "\u0000",
    );

  const notify = (raw: SessionReplacementInput): ThreadEventEnvelope | null => {
    const record = classifySessionReplacement(raw);
    if (record === null) {
      return null;
    }
    const key = keyOf(record);
    if (lastKeyByThread.get(record.threadId) === key) {
      return null;
    }
    lastKeyByThread.set(record.threadId, key);
    return store.appendSessionReplaced(record.threadId, {
      reason: record.reason,
      previousSessionKey: record.previousSessionKey,
      newSessionKey: record.newSessionKey,
    });
  };

  return Object.freeze({
    notifyCompaction: (raw) => notify({ ...raw, source: "compaction" }),
    notifyMidnightRollover: (raw) => notify({ ...raw, source: "midnight_rollover" }),
    notifyNewSession: (raw) => notify({ ...raw, source: "new_session" }),
    notifySessionReplacement: notify,
    resetDedupe: (threadId) => {
      if (threadId === undefined) {
        lastKeyByThread.clear();
      } else {
        lastKeyByThread.delete(threadId);
      }
    },
  });
}

export type ThreadRuntimeHandle = {
  sessionCard: (threadId: string, card: ThreadSessionCard) => void;
  setSessionCards: (fn: ThreadSessionCardsProvider) => void;
  /** K8-1: record a session changeover on the runtime's event log. */
  notifySessionReplacement: (raw: SessionReplacementInput) => ThreadEventEnvelope | null;
};

// --- Runtime -----------------------------------------------------------------------------

function asEvent(value: unknown): ThreadRuntimeEvent {
  return value && typeof value === "object" ? (value as ThreadRuntimeEvent) : {};
}

function asContext(value: unknown): ThreadRuntimeContext {
  return value && typeof value === "object" ? (value as ThreadRuntimeContext) : {};
}

function errorText(error: unknown): string {
  return String((error as { message?: unknown } | null | undefined)?.message || error);
}

// The optional childRequests adapter is deliberately not supplied until P7 lands.
export function registerThreadRuntime(
  api: ThreadRuntimeApi,
  {
    events,
    lifecycle,
    pending,
    access,
    config,
    lock,
    resolveParent = () => "",
    childRequests = null,
  }: RegisterThreadRuntimeOptions,
): ThreadRuntimeHandle {
  let client: ThreadRuntimeClient | undefined;
  let ready = false;
  let stopping = false;
  let generation = 0;
  let collecting = false;
  let buffered: RuntimeEventFrame[] = [];
  let initial: Promise<unknown> = Promise.resolve();
  let sessionCards: ThreadSessionCardsProvider = () => [];
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const knownApprovals = new Map<string, string>();
  const uncertain = new Set<string>();
  const questionActivity = new Map<string, number>();
  const hydrated = new Set<string>();
  const keyOf = (event: ThreadRuntimeEvent, ctx: ThreadRuntimeContext): string =>
    String(ctx?.sessionKey || event?.sessionKey || "");
  const fail = (error: unknown): void => {
    api.logger?.warn?.(`thread runtime: ${errorText(error)}`);
  };
  const guarded =
    (
      fn: (event: ThreadRuntimeEvent, ctx: ThreadRuntimeContext) => unknown,
    ): ((event?: unknown, ctx?: unknown) => unknown) =>
    (event, ctx) => {
      try {
        return fn(asEvent(event), asContext(ctx));
      } catch (error) {
        fail(error);
        return undefined;
      }
    };
  const guardedFrame =
    (fn: (frame: RuntimeEventFrame) => void) =>
    (frame?: unknown): void => {
      try {
        fn(frame && typeof frame === "object" ? (frame as RuntimeEventFrame) : {});
      } catch (error) {
        fail(error);
      }
    };

  // Read the same persisted tool result as the existing question card, on first
  // access to each thread. A live message/tool hook wins over an in-flight read.
  async function hydrateQuestion(threadId: string): Promise<void> {
    if (hydrated.has(threadId)) {
      return;
    }
    const version = questionActivity.get(threadId) || 0;
    if (version) {
      hydrated.add(threadId);
      return;
    }
    const history = (await access.rpc("chat.history", {
      sessionKey: threadId,
      limit: 1000,
    })) as { messages?: unknown[] } | null | undefined;
    if (!Array.isArray(history?.messages)) {
      throw new Error("invalid question history");
    }
    if ((questionActivity.get(threadId) || 0) !== version) {
      hydrated.add(threadId);
      return;
    }
    let boundary = false;
    for (const entry of [...history.messages].reverse()) {
      const message = asEvent(entry);
      if (message?.role === "user") {
        const text = messageText(message.content);
        if (
          text.trim() &&
          !isInternalMessage(text) &&
          message.provenance?.kind !== "inter_session"
        ) {
          boundary = true;
          break;
        }
      }
      if (/^toolresult$/i.test(String(message?.role || "")) && message.toolName === "ask_user") {
        boundary = true;
        if (message.isError === true) {
          break;
        }
        const record = parseAskToolResult(messageText(message.content));
        const id = String(record?.id || message.toolCallId || "");
        if (record && id && !pending.get(id)) {
          pending.registerPending({ id, threadId, source: "user_question", payload: record });
        }
        break;
      }
    }
    if (!boundary && history.messages.length >= 1000) {
      throw new Error("question history exceeds recovery window");
    }
    hydrated.add(threadId);
  }

  function ingest(item: unknown, source: string): void {
    const record = asEvent(item);
    const request = (
      record.request && typeof record.request === "object" ? record.request : {}
    ) as Record<string, unknown>;
    const threadId = String(request.sessionKey || record.sessionKey || "");
    const id = String(record.id || "");
    if (!threadId || !id || pending.get(id)) {
      return;
    }
    const expiresAt = Number.isFinite(record.expiresAtMs) ? (record.expiresAtMs as number) : null;
    pending.registerPending({
      id,
      threadId,
      source,
      at: Number.isFinite(record.createdAtMs) ? (record.createdAtMs as number) : Date.now(),
      expiresAt,
      payload: request,
    });
    knownApprovals.set(id, threadId);
    childRequests?.onRequest?.(pending.get(id));
    if (expiresAt !== null) {
      const delay = Math.max(0, Math.min(2147483647, expiresAt - Date.now()));
      const timer = setTimeout(() => {
        timers.delete(id);
        pending.sweepExpired();
        uncertain.delete(id);
      }, delay);
      timer.unref?.();
      timers.set(id, timer);
    }
  }

  function sessionCard(
    threadId: string,
    card: ThreadSessionCard | null | undefined,
    live = false,
  ): void {
    if (!threadId || !card?.id) {
      return;
    }
    const id = String(card.id);
    if (!pending.get(id) && (card.state === "pending" || live)) {
      pending.registerPending({
        id,
        threadId,
        source: "session_action_approval",
        at: card.createdAt,
        expiresAt: card.expiresAt,
        payload: card,
      });
      if (card.state === "pending" && Number.isFinite(card.expiresAt)) {
        const timer = setTimeout(
          () => {
            timers.delete(id);
            pending.sweepExpired();
          },
          Math.max(0, Math.min(2147483647, (card.expiresAt as number) - Date.now())),
        );
        timer.unref?.();
        timers.set(id, timer);
      }
    }
    const record = pending.get(id);
    if (record?.state !== "pending") {
      return;
    }
    if (card.state !== "pending") {
      clearTimeout(timers.get(id));
      timers.delete(id);
    }
    if (card.state === "dismissed") {
      pending.cancel(id);
    } else if (card.state === "expired") {
      pending.sweepExpired();
    } else if (card.state !== "pending") {
      pending.resolve(id, { resolution: card.state });
    }
  }

  function resolved(item: unknown): void {
    const record = asEvent(item);
    const id = String(record.id || "");
    const current = pending.get(id);
    if (!current || current.state !== "pending") {
      return;
    }
    clearTimeout(timers.get(id));
    timers.delete(id);
    pending.resolve(id, { resolution: record.decision ?? null });
    uncertain.delete(id);
    childRequests?.onRequest?.(pending.get(id));
  }

  function applyEvent(frame: RuntimeEventFrame): void {
    const name = frame?.event ?? "";
    const source = name.startsWith("exec.approval.")
      ? "exec_approval"
      : name.startsWith("plugin.approval.")
        ? "session_action_approval"
        : "";
    if (!source) {
      return;
    }
    if (name.endsWith(".requested")) {
      ingest(frame.payload, source);
    }
    if (name.endsWith(".resolved")) {
      resolved(frame.payload);
    }
  }

  function onEvent(frame: RuntimeEventFrame): void {
    if (collecting) {
      buffered.push(frame);
    } else {
      applyEvent(frame);
    }
  }

  async function sync(current: number): Promise<void> {
    ready = false;
    collecting = true;
    buffered = [];
    const [exec, plugin] = await Promise.all([
      client!.request("exec.approval.list", {}),
      client!.request("plugin.approval.list", {}),
    ]);
    if (current !== generation || stopping) {
      return;
    }
    if (!Array.isArray(exec) || !Array.isArray(plugin)) {
      throw new Error("invalid approval list response");
    }
    for (const item of exec) {
      ingest(item, "exec_approval");
    }
    for (const item of plugin) {
      ingest(item, "session_action_approval");
    }
    const present = new Set([...exec, ...plugin].map((item) => String(asEvent(item).id || "")));
    for (const id of knownApprovals.keys()) {
      if (pending.get(id)?.state === "pending" && !present.has(id)) {
        uncertain.add(id);
      }
    }
    collecting = false;
    for (const frame of buffered) {
      applyEvent(frame);
    }
    buffered = [];
    ready = true;
  }

  api.on?.("gateway_start", async () => {
    try {
      stopping = false;
      const sdk = await access.sdk("gateway-runtime");
      if (!sdk || typeof sdk.createOperatorApprovalsGatewayClient !== "function") {
        throw new Error("approval event client unavailable");
      }
      client = await sdk.createOperatorApprovalsGatewayClient({
        config: config(),
        clientDisplayName: "Pinkie thread runtime",
        onEvent: guardedFrame(onEvent),
        onHelloOk: () => {
          const current = ++generation;
          initial = sync(current).catch((error) => {
            if (current !== generation || stopping) {
              return;
            }
            collecting = false;
            ready = false;
            fail(error);
          });
        },
        onClose: () => {
          ready = false;
          ++generation;
        },
        onConnectError: fail,
      });
      client.start();
    } catch (error) {
      fail(error);
    }
  });
  api.on?.("gateway_stop", () => {
    stopping = true;
    ready = false;
    ++generation;
    client?.stop();
    for (const timer of timers.values()) {
      clearTimeout(timer);
    }
    timers.clear();
  });

  api.on?.(
    "before_agent_run",
    guarded((event, ctx) => {
      const key = keyOf(event, ctx);
      if (!key) {
        return;
      }
      const state: RunState = lifecycle.getState(key).state;
      if (state === "running") {
        return;
      }
      if (["completed", "failed", "aborted"].includes(state)) {
        lifecycle.markQueued(key);
      }
      lifecycle.markRunning(key);
    }),
  );
  api.on?.(
    "agent_end",
    guarded((event, ctx) => {
      const key = keyOf(event, ctx);
      if (!key) {
        return;
      }
      const state: RunState = lifecycle.getState(key).state;
      if (!["running", "waiting", "queued"].includes(state)) {
        return;
      }
      if (/abort|cancel|interrupt|stop requested/i.test(String(event.error || ""))) {
        lifecycle.markInterrupted(key);
      } else if (state === "running") {
        lifecycle.markEnded(key, event.success === true ? "completed" : "failed");
      }
    }),
  );
  api.on?.(
    "after_tool_call",
    guarded((event, ctx) => {
      const key = keyOf(event, ctx);
      if (
        !key ||
        (event.toolName || event.name) !== "ask_user" ||
        event.error ||
        event.isError ||
        event.result?.isError
      ) {
        return;
      }
      questionActivity.set(key, (questionActivity.get(key) || 0) + 1);
      const id = String(event.toolCallId || ctx.toolCallId || event.result?.details?.id || "");
      if (!id || pending.get(id)) {
        return;
      }
      pending.registerPending({
        id,
        threadId: key,
        source: "user_question",
        payload: event.result?.details || event.params || {},
      });
      if (lifecycle.getState(key).state === "running") {
        lifecycle.markWaiting(key);
      }
    }),
  );
  api.on?.(
    "message_received",
    guarded((event, ctx) => {
      const key = keyOf(event, ctx);
      const text = messageText(event.content ?? event.body ?? event.prompt);
      if (
        !key ||
        !text.trim() ||
        isInternalMessage(text) ||
        event.provenance?.kind === "inter_session"
      ) {
        return;
      }
      questionActivity.set(key, (questionActivity.get(key) || 0) + 1);
      for (const record of pending.listPending(key)) {
        if (record.source === "user_question") {
          resolved({ id: record.id });
        }
      }
    }),
  );

  const method = (
    name: string,
    fn: (threadId: string, params: Record<string, unknown>) => unknown,
  ): void => {
    api.registerGatewayMethod(
      name,
      async ({ params, respond }) => {
        try {
          const threadId = typeof params?.threadId === "string" ? params.threadId.trim() : "";
          if (!threadId) {
            throw new Error("threadId is required");
          }
          lock?.assertSessionAllowed?.(threadId);
          lock?.assertSessionAllowed?.(resolveParent(threadId) || threadId);
          await initial;
          if (!ready) {
            throw new Error("approval state is unavailable");
          }
          if (
            [...uncertain].some(
              (id) => knownApprovals.get(id) === threadId && pending.get(id)?.state === "pending",
            )
          ) {
            throw new Error("approval state could not be recovered after disconnect");
          }
          for (const card of sessionCards(threadId)) {
            sessionCard(threadId, card);
          }
          await hydrateQuestion(threadId);
          if (!ready) {
            throw new Error("approval state is unavailable");
          }
          respond(true, fn(threadId, params ?? {}));
        } catch (error) {
          respond(false, undefined, { code: "UNAVAILABLE", message: errorText(error) });
        }
      },
      { scope: "operator.admin" },
    );
  };
  method("pinkie.thread.pending", (threadId) => ({
    requests: pending.listPending(threadId),
  }));
  method("pinkie.thread.events", (threadId, params) => ({
    ...events.replayAfter(threadId, params.afterSequence as number | null | undefined),
    // K8-1 (#849): clients resume from the last sequence seen on reconnect;
    // without it they cannot tell a clean delta from a retention eviction.
    lastSequence: events.stats(threadId).lastSequence,
    lifecycle: lifecycle.getState(threadId),
  }));
  const sessionReplacement = createSessionReplacementTracker(events);
  return {
    sessionCard: (key, card) => sessionCard(key, card, true),
    setSessionCards: (fn) => {
      sessionCards = fn;
    },
    notifySessionReplacement: (raw) => sessionReplacement.notifySessionReplacement(raw),
  };
}
