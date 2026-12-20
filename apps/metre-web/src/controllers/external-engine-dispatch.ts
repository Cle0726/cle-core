// Routes live-shell writes through the gateway bridge without storing credentials.
import { AgentsBridgeClient, type BridgeConnectionState, type ExternalProviderName, type RuntimePolicyLike } from "../transport/bridge-client.js";
import type { EngineMenuState } from "../components/engine-menu/engine-menu-state.js";

interface Rpc {
  request(method: string, params?: Readonly<Record<string, unknown>>): Promise<unknown>;
}

function provider(id: string | null | undefined): ExternalProviderName | null {
  return id === "claude" || id === "codex" || id === "antigravity" ? id : null;
}

class ExternalAttachmentError extends Error {
  constructor() {
    super("外部引擎暂不支持发送附件，请移除附件或切换到内置引擎后重试");
    this.name = "ExternalAttachmentError";
  }
}

class ExternalTurnCancelledError extends Error {
  constructor() {
    super("已停止，消息未发送");
    this.name = "ExternalTurnCancelledError";
  }
}

/** Never expose raw provider output: it may contain sensitive details. */
export function describeDispatchError(error: unknown): { message: string; code?: number } {
  if (error instanceof ExternalTurnCancelledError || error instanceof ExternalAttachmentError) {
    return { message: error.message };
  }
  const detail = error instanceof Error ? error.message.toLowerCase() : "";
  if (/quota|rate.limit|429/.test(detail)) {
    return { code: 429, message: "外部引擎额度不足，请稍后重试" };
  }
  if (/auth|login|unauthorized|401|403/.test(detail)) {
    return { code: 401, message: "请先登录外部引擎" };
  }
  return { message: "外部引擎操作失败，请检查本机网关" };
}

/** Intercepts only shell actions; other requests retain their original gateway contract. */
export function createExternalEngineDispatch(options: {
  rpc: Rpc;
  getConnectionState(): BridgeConnectionState;
  getMenu(): EngineMenuState | null;
  onError(error: unknown): void;
  getPolicy?(): RuntimePolicyLike | undefined;
}): Rpc {
  const bridge = new AgentsBridgeClient({ rpc: options.rpc, getConnectionState: options.getConnectionState });
  const queues = new Map<string, Promise<unknown>>();
  const cancelVersions = new Map<string, number>();
  const stopping = new Map<string, Promise<boolean>>();
  const aborts = new Map<string, Promise<unknown>>();
  const starting = new Set<string>();
  function stopExternal(threadId: string): Promise<boolean> {
    const existing = stopping.get(threadId);
    if (existing) { return existing; }
    const operation = (async () => {
      const session = await bridge.getSession(threadId);
      if (session?.status !== "open") { return false; }
      await bridge.stop(threadId, { reason: "user-requested" });
      return true;
    })();
    stopping.set(threadId, operation);
    void operation.then(
      () => { if (stopping.get(threadId) === operation) { stopping.delete(threadId); } },
      () => { if (stopping.get(threadId) === operation) { stopping.delete(threadId); } },
    );
    return operation;
  }
  async function dispatch(method: string, params: Readonly<Record<string, unknown>>, menu: EngineMenuState | null, version?: number): Promise<unknown> {
    if (method === "chat.send" && typeof params.sessionKey === "string") {
      const selected = provider(menu?.selectedEngineId);
      if (selected) {
        const threadId = params.sessionKey;
        const cancelled = () => version !== undefined && (cancelVersions.get(threadId) ?? 0) !== version;
        if (cancelled()) { throw new ExternalTurnCancelledError(); }
        let session = await bridge.getSession(threadId);
        if (cancelled()) { throw new ExternalTurnCancelledError(); }
        if (session?.status === "open" && session.provider !== selected) {
          await bridge.stop(threadId, { reason: "engine-switch" });
          session = null;
        }
        if (cancelled()) { throw new ExternalTurnCancelledError(); }
        const model = menu?.selectedModelId ?? null;
        const policy = options.getPolicy?.();
        if (!session || session.status !== "open") {
          starting.add(threadId);
          try {
            await bridge.start({ threadId, provider: selected, model, ...(policy ? { policy } : {}) });
          } finally {
            starting.delete(threadId);
          }
        }
        if (cancelled()) {
          await stopExternal(threadId);
          throw new ExternalTurnCancelledError();
        }
        return bridge.sendTurn({ threadId, turnId: String(params.idempotencyKey), input: params.message, model, ...(policy ? { policy } : {}) });
      }
    }
    if (method === "chat.abort" && typeof params.sessionKey === "string") {
      const session = await bridge.getSession(params.sessionKey);
      if (session?.status === "open") {
        return bridge.stop(params.sessionKey, { reason: "user-requested" });
      }
    }
    if ((method === "thread.pending.resolve" || method === "thread.pending.cancel") &&
        typeof params.requestId === "string" && typeof params.threadId === "string" && !params.descendant) {
      const sessions = await bridge.listSessions();
      // Request IDs are local to an adapter. Only the gateway knows the descendant tree.
      const { threadId, requestId } = params;
      const session = sessions.find((item) =>
        item.threadId === threadId && item.status === "open" && item.pendingRequestIds.includes(requestId));
      if (session) {
        const resolution = params.resolution;
        const approved = method === "thread.pending.resolve" && typeof resolution === "object" && resolution !== null && "decision" in resolution && resolution.decision === "approve";
        if (method === "thread.pending.cancel" || approved) {
          return bridge.respondApproval({ threadId: session.threadId, requestId: params.requestId, decision: approved ? "allow" : "deny" });
        }
        throw new Error("当前外部引擎的此类请求暂不支持回复");
      }
    }
    return options.rpc.request(method, params);
  }
  return {
    async request(method, params = {}) {
      const menu = options.getMenu();
      try {
        if (method === "chat.abort" && typeof params.sessionKey === "string") {
          const key = params.sessionKey;
          const pending = queues.get(key);
          if (pending) {
            cancelVersions.set(key, (cancelVersions.get(key) ?? 0) + 1);
            const existingAbort = aborts.get(key);
            if (existingAbort) { return await existingAbort; }
            const abort = (async () => {
              // The gateway exposes a session as open before its adapter has
              // finished starting. Unloading it then can precede startup and
              // leave the newly opened adapter behind.
              if (!starting.has(key) && await stopExternal(key)) { return { aborted: true }; }
              await pending.catch(() => {});
              await stopExternal(key);
              return { aborted: true };
            })();
            aborts.set(key, abort);
            try { return await abort; } finally { if (aborts.get(key) === abort) { aborts.delete(key); } }
          }
        }
        // Serialize sends for the same thread so two rapid first turns cannot race start.
        if (method === "chat.send" && typeof params.sessionKey === "string" && provider(menu?.selectedEngineId)) {
          // sendTurn currently maps only the message. Reject before starting or switching
          // sessions so the composer can retain the complete queued item for retry.
          if (Array.isArray(params.attachments) && params.attachments.length > 0) {
            throw new ExternalAttachmentError();
          }
          const key = params.sessionKey;
          const version = cancelVersions.get(key) ?? 0;
          const previous = queues.get(key) ?? Promise.resolve();
          const abort = aborts.get(key);
          const next = previous.catch(() => {}).then(() => abort).then(() => dispatch(method, params, menu, version));
          queues.set(key, next);
          try { return await next; } finally { if (queues.get(key) === next) { queues.delete(key); cancelVersions.delete(key); } }
        }
        return await dispatch(method, params, menu);
      } catch (error) {
        options.onError(error);
        throw error;
      }
    },
  };
}
