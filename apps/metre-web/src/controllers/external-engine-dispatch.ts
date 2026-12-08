// Routes live-shell writes through the gateway bridge without storing credentials.
import { AgentsBridgeClient, type BridgeConnectionState, type ExternalProviderName } from "../transport/bridge-client.js";
import type { EngineMenuState } from "../components/engine-menu/engine-menu-state.js";

interface Rpc {
  request(method: string, params?: Readonly<Record<string, unknown>>): Promise<unknown>;
}

function provider(id: string | null | undefined): ExternalProviderName | null {
  return id === "claude" || id === "codex" || id === "antigravity" ? id : null;
}

/** Never expose raw provider output: it may contain sensitive details. */
export function describeDispatchError(error: unknown): { message: string; code?: number } {
  const detail = error instanceof Error ? error.message.toLowerCase() : "";
  if (/quota|rate.limit|429/.test(detail)) {
    return { code: 429, message: "\u5916\u90e8\u5f15\u64ce\u989d\u5ea6\u4e0d\u8db3\uff0c\u8bf7\u7a0d\u540e\u91cd\u8bd5" };
  }
  if (/auth|login|unauthorized|401|403/.test(detail)) {
    return { code: 401, message: "\u8bf7\u5148\u767b\u5f55\u5916\u90e8\u5f15\u64ce" };
  }
  return { message: "\u5916\u90e8\u5f15\u64ce\u64cd\u4f5c\u5931\u8d25\uff0c\u8bf7\u68c0\u67e5\u672c\u673a\u7f51\u5173" };
}

/** Intercepts only shell actions; other requests retain their original gateway contract. */
export function createExternalEngineDispatch(options: {
  rpc: Rpc;
  getConnectionState(): BridgeConnectionState;
  getMenu(): EngineMenuState | null;
  onError(error: unknown): void;
}): Rpc {
  const bridge = new AgentsBridgeClient({ rpc: options.rpc, getConnectionState: options.getConnectionState });
  const queues = new Map<string, Promise<unknown>>();
  async function dispatch(method: string, params: Readonly<Record<string, unknown>>, menu: EngineMenuState | null): Promise<unknown> {
    if (method === "chat.send" && typeof params.sessionKey === "string") {
      const selected = provider(menu?.selectedEngineId);
      if (selected) {
        const threadId = params.sessionKey;
        let session = await bridge.getSession(threadId);
        if (session?.status === "open" && session.provider !== selected) {
          await bridge.stop(threadId, { reason: "engine-switch" });
          session = null;
        }
        const model = menu?.selectedModelId ?? null;
        if (!session || session.status !== "open") {
          await bridge.start({ threadId, provider: selected, model });
        }
        return bridge.sendTurn({ threadId, turnId: String(params.idempotencyKey), input: params.message, model });
      }
    }
    if (method === "chat.abort" && typeof params.sessionKey === "string") {
      const session = await bridge.getSession(params.sessionKey);
      if (session?.status === "open") {
        return bridge.stop(params.sessionKey, { reason: "user-requested" });
      }
    }
    if ((method === "thread.pending.resolve" || method === "thread.pending.cancel") && typeof params.requestId === "string") {
      const sessions = await bridge.listSessions();
      const session = sessions.find((item) => item.status === "open" && item.pendingRequestIds.includes(params.requestId as string));
      if (session) {
        const resolution = params.resolution;
        const approved = method === "thread.pending.resolve" && typeof resolution === "object" && resolution !== null && "decision" in resolution && resolution.decision === "approve";
        if (method === "thread.pending.cancel" || approved) {
          return bridge.respondApproval({ threadId: session.threadId, requestId: params.requestId, decision: approved ? "allow" : "deny" });
        }
        throw new Error("\u5f53\u524d\u5916\u90e8\u5f15\u64ce\u7684\u6b64\u7c7b\u8bf7\u6c42\u6682\u4e0d\u652f\u6301\u56de\u590d");
      }
    }
    return options.rpc.request(method, params);
  }
  return {
    async request(method, params = {}) {
      const menu = options.getMenu();
      try {
        // Serialize sends for the same thread so two rapid first turns cannot race start.
        if (method === "chat.send" && typeof params.sessionKey === "string" && provider(menu?.selectedEngineId)) {
          const key = params.sessionKey;
          const previous = queues.get(key) ?? Promise.resolve();
          const next = previous.catch(() => {}).then(() => dispatch(method, params, menu));
          queues.set(key, next);
          try { return await next; } finally { if (queues.get(key) === next) { queues.delete(key); } }
        }
        return await dispatch(method, params, menu);
      } catch (error) {
        options.onError(error);
        throw error;
      }
    },
  };
}
