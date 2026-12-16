import { describe, expect, it, vi } from "vitest";
import { createExternalEngineDispatch } from "../../apps/metre-web/src/controllers/external-engine-dispatch.js";
import { createAgentsBridge, type SessionRuntime } from "./agents-bridge/index.js";
import { createAgentsBridgeHandlers } from "./server-methods/agents-bridge.js";
import { createThreadEventsSubsystem } from "./thread-events-subsystem.js";

describe("Metre external engine startup cancellation", () => {
  it("closes the real bridge session after the underlying startup has finished", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let runtimeOpen = false;
    const startTurn = vi.fn(async () => ({}));
    const unloadThread = vi.fn(async () => {
      runtimeOpen = false;
    });
    const ensureThread = vi.fn(async () => {
      await gate;
      runtimeOpen = true;
      return { providerThreadId: "fake-thread" };
    });
    const noop = async () => ({});
    const runtime = {
      ensureThread,
      unloadThread,
      startTurn,
      resumeThread: noop,
      steerTurn: noop,
      interruptTurn: noop,
      respondToRuntimeRequest: noop,
      readThreadSnapshot: noop,
      rollbackThread: noop,
      forkThread: noop,
      events: { async *[Symbol.asyncIterator]() {} },
    } as unknown as SessionRuntime;
    const subsystem = createThreadEventsSubsystem();
    const bridge = createAgentsBridge({
      adapters: { claude: runtime },
      threadEventStore: subsystem.events,
    });
    const handlers = createAgentsBridgeHandlers(bridge);
    const rpc = {
      async request(method: string, params?: Readonly<Record<string, unknown>>): Promise<unknown> {
        let payload: unknown;
        let failure: unknown;
        const handler = handlers[method];
        if (!handler) {
          throw new Error(`unexpected method ${method}`);
        }
        await handler({
          params,
          respond: (ok: boolean, result: unknown, error: unknown) => {
            if (ok) {
              payload = result;
            } else {
              failure = error;
            }
          },
        } as never);
        if (failure) {
          throw failure;
        }
        return payload;
      },
    };
    const dispatch = createExternalEngineDispatch({
      rpc,
      getConnectionState: () => "connected",
      getMenu: () => ({ engines: [], selectedEngineId: "claude", selectedModelId: null }),
      onError: vi.fn(),
    });
    try {
      const send = dispatch.request("chat.send", {
        sessionKey: "thread",
        message: "hello",
        idempotencyKey: "one",
      });
      const sendResult = send.catch((error: unknown) => error);
      await vi.waitFor(() => expect(ensureThread).toHaveBeenCalledTimes(1));
      const stop = dispatch.request("chat.abort", { sessionKey: "thread" });
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 0);
      });
      expect(unloadThread).not.toHaveBeenCalled();
      release();
      const [error] = await Promise.all([sendResult, stop]);
      expect(error).toMatchObject({ message: "已停止，消息未发送" });
      expect(startTurn).not.toHaveBeenCalled();
      expect(bridge.getSession("thread")?.status).toBe("closed");
      expect(unloadThread).toHaveBeenCalledTimes(1);
      expect(runtimeOpen).toBe(false);
    } finally {
      release();
      await bridge.closeAll();
    }
  });
});
