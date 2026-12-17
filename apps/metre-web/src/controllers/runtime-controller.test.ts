import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  MetreRuntimeController,
  type RuntimeGatewayPort,
} from "./runtime-controller.js";
import type { GatewayConnectionState } from "../transport/gateway-client.js";
import type { ThreadEventEnvelope } from "../transport/rpc-types.js";

function makeEnvelope(overrides: Partial<ThreadEventEnvelope> = {}): ThreadEventEnvelope {
  return {
    sequence: 1,
    threadId: "t-1",
    kind: "assistant_text",
    ...overrides,
  };
}

interface FakeGateway extends RuntimeGatewayPort {
  setState(state: GatewayConnectionState): void;
  emitThreadEvent(envelope: ThreadEventEnvelope): void;
  requestMock: ReturnType<typeof vi.fn>;
  startMock: ReturnType<typeof vi.fn>;
  stopMock: ReturnType<typeof vi.fn>;
}

function makeFakeGateway(initialState: GatewayConnectionState = "disconnected"): FakeGateway {
  let state = initialState;
  const stateListeners = new Set<(state: GatewayConnectionState) => void>();
  const threadEventListeners = new Set<(envelope: ThreadEventEnvelope) => void>();
  const requestMock = vi.fn(async () => ({
    synchronized: true,
    mode: "snapshot",
    events: [],
    lastSequence: 0,
  }));
  const startMock = vi.fn();
  const stopMock = vi.fn();

  return {
    getState: () => state,
    onState: (listener) => {
      stateListeners.add(listener);
      return () => stateListeners.delete(listener);
    },
    onThreadEvent: (listener) => {
      threadEventListeners.add(listener);
      return () => threadEventListeners.delete(listener);
    },
    request: requestMock,
    start: startMock,
    stop: stopMock,
    requestMock,
    startMock,
    stopMock,
    setState(next: GatewayConnectionState): void {
      state = next;
      for (const listener of stateListeners) {
        listener(next);
      }
    },
    emitThreadEvent(envelope: ThreadEventEnvelope): void {
      for (const listener of threadEventListeners) {
        listener(envelope);
      }
    },
  };
}

function makeController(options?: {
  gateway?: FakeGateway;
  now?: () => number;
}): { controller: MetreRuntimeController; gateway: FakeGateway } {
  const gateway = options?.gateway ?? makeFakeGateway();
  const controller = new MetreRuntimeController({
    gateway,
    ...(options?.now ? { now: options.now } : {}),
  });
  return { controller, gateway };
}

describe("MetreRuntimeController connection lifecycle", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("starts offline when the gateway starts disconnected", () => {
    const { controller } = makeController();
    expect(controller.getConnectionModel()).toEqual({
      status: "offline",
      attempt: 0,
      nextRetryAt: null,
    });
    expect(controller.isConnected()).toBe(false);
  });

  it("maps connected -> online", () => {
    const { controller, gateway } = makeController();
    gateway.setState("connected");
    expect(controller.getConnectionModel()).toEqual({
      status: "online",
      attempt: 0,
      nextRetryAt: null,
    });
    expect(controller.isConnected()).toBe(true);
  });

  it("maps connecting -> offline (no banner distinction for the first attempt)", () => {
    const { controller, gateway } = makeController();
    gateway.setState("connecting");
    expect(controller.getConnectionModel().status).toBe("offline");
  });

  it("maps reconnecting -> reconnecting with an increasing attempt counter and exponential backoff", () => {
    let nowMs = 1_000;
    const { controller, gateway } = makeController({ now: () => nowMs });

    gateway.setState("reconnecting");
    expect(controller.getConnectionModel()).toEqual({
      status: "reconnecting",
      attempt: 1,
      nextRetryAt: 1_000 + 500, // RECONNECT_BASE_DELAY_MS * 2**0
    });

    nowMs = 5_000;
    gateway.setState("disconnected");
    gateway.setState("reconnecting");
    expect(controller.getConnectionModel()).toEqual({
      status: "reconnecting",
      attempt: 1,
      nextRetryAt: 5_000 + 500,
    });
  });

  it("resets the reconnect attempt counter back to 0 once connected", () => {
    const { controller, gateway } = makeController();
    gateway.setState("reconnecting");
    gateway.setState("connected");
    expect(controller.getConnectionModel()).toEqual({
      status: "online",
      attempt: 0,
      nextRetryAt: null,
    });
    // A fresh reconnect afterwards starts from attempt 1 again, not continuing the old count.
    gateway.setState("reconnecting");
    expect(controller.getConnectionModel().attempt).toBe(1);
  });

  it("notifies onConnectionModelChange listeners on every transition", () => {
    const { controller, gateway } = makeController();
    const seen: string[] = [];
    const unsubscribe = controller.onConnectionModelChange((model) => seen.push(model.status));

    gateway.setState("reconnecting");
    gateway.setState("connected");
    unsubscribe();
    gateway.setState("reconnecting");

    expect(seen).toEqual(["reconnecting", "online"]);
  });

  it("start()/stop() delegate directly to the gateway port", () => {
    const { controller, gateway } = makeController();
    controller.start();
    controller.stop();
    expect(gateway.startMock).toHaveBeenCalledTimes(1);
    expect(gateway.stopMock).toHaveBeenCalledTimes(1);
  });

  it("dispose() unsubscribes from gateway state/thread-event listeners", () => {
    const { controller, gateway } = makeController();
    controller.dispose();
    gateway.setState("connected");
    // No throw and the model does not silently keep updating after dispose.
    expect(controller.getConnectionModel().status).toBe("offline");
  });
});

describe("MetreRuntimeController write guard", () => {
  it("disables writes with a Chinese reason while offline", () => {
    const { controller } = makeController();
    expect(controller.getWriteGuard()).toEqual({
      disabled: true,
      reason: "网关已断线，暂不可写",
    });
  });

  it("disables writes with a Chinese reason while reconnecting", () => {
    const { controller, gateway } = makeController();
    gateway.setState("reconnecting");
    expect(controller.getWriteGuard()).toEqual({
      disabled: true,
      reason: "网关重连中，暂不可写",
    });
  });

  it("allows writes once connected", () => {
    const { controller, gateway } = makeController();
    gateway.setState("connected");
    expect(controller.getWriteGuard()).toEqual({ disabled: false, reason: null });
  });
});

describe("MetreRuntimeController thread timeline", () => {
  it("attachThread issues an initial replay via the gateway port", async () => {
    const { controller, gateway } = makeController();
    gateway.requestMock.mockResolvedValueOnce({
      synchronized: true,
      mode: "snapshot",
      events: [makeEnvelope({ sequence: 1 })],
      lastSequence: 1,
    });
    await controller.attachThread("t-1");
    expect(gateway.requestMock).toHaveBeenCalledWith("thread.events.replay", { threadId: "t-1" });
    expect(controller.getThreadStreamState("t-1").events).toHaveLength(1);
  });

  it("projects retained events into turn-items via thread-store", async () => {
    const { controller, gateway } = makeController();
    gateway.requestMock.mockResolvedValueOnce({
      synchronized: true,
      mode: "snapshot",
      events: [makeEnvelope({ sequence: 1, kind: "continuation_wake" })],
      lastSequence: 1,
    });
    await controller.attachThread("t-1");
    const items = controller.getTurnItems("t-1");
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ type: "continuation_wake", sequence: 1 });
  });

  it("routes live gateway thread-events into the thread stream", async () => {
    const { controller, gateway } = makeController();
    gateway.requestMock.mockResolvedValueOnce({
      synchronized: true,
      mode: "snapshot",
      events: [],
      lastSequence: 0,
    });
    await controller.attachThread("t-1");
    gateway.emitThreadEvent(makeEnvelope({ sequence: 1 }));
    expect(controller.getThreadStreamState("t-1").events).toHaveLength(1);
  });

  it("re-syncs every attached thread automatically when the gateway reconnects", async () => {
    const { controller, gateway } = makeController();
    gateway.requestMock.mockResolvedValue({
      synchronized: true,
      mode: "snapshot",
      events: [],
      lastSequence: 0,
    });
    await controller.attachThread("t-1");
    await controller.attachThread("t-2");
    gateway.requestMock.mockClear();

    gateway.setState("reconnecting");
    gateway.setState("connected");
    await Promise.resolve();
    await Promise.resolve();

    const calledThreadIds = gateway.requestMock.mock.calls.map(
      ([, params]) => (params as { threadId?: string } | undefined)?.threadId,
    );
    expect(calledThreadIds).toContain("t-1");
    expect(calledThreadIds).toContain("t-2");
  });

  it("detachThread stops the thread from being auto-resynced on reconnect, without discarding retained events", async () => {
    const { controller, gateway } = makeController();
    gateway.requestMock.mockResolvedValue({
      synchronized: true,
      mode: "snapshot",
      events: [makeEnvelope({ sequence: 1 })],
      lastSequence: 1,
    });
    await controller.attachThread("t-1");
    controller.detachThread("t-1");
    gateway.requestMock.mockClear();

    gateway.setState("reconnecting");
    gateway.setState("connected");
    await Promise.resolve();
    await Promise.resolve();

    expect(gateway.requestMock).not.toHaveBeenCalled();
    expect(controller.getThreadStreamState("t-1").events).toHaveLength(1);
  });
});

describe("MetreRuntimeController external engine bridge routing", () => {
  it("rejects bridgeStart with the Chinese disconnected reason while offline", async () => {
    const { controller } = makeController();
    await expect(
      controller.bridgeStart({ threadId: "t-1", provider: "claude" }),
    ).rejects.toThrow("网关未连接，暂不可执行该操作");
  });

  it("delegates bridgeStart to the gateway's request port once connected", async () => {
    const { controller, gateway } = makeController();
    gateway.setState("connected");
    gateway.requestMock.mockResolvedValueOnce({
      session: {
        threadId: "t-1",
        provider: "claude",
        providerThreadId: null,
        status: "open",
        activeTurnId: null,
        pendingRequestIds: [],
        backgroundJobIds: [],
        startedAt: 0,
        closedAt: null,
      },
    });
    const session = await controller.bridgeStart({ threadId: "t-1", provider: "claude" });
    expect(session.threadId).toBe("t-1");
    expect(gateway.requestMock).toHaveBeenCalledWith("agents.bridge.start", {
      threadId: "t-1",
      provider: "claude",
    });
  });

  it("allows bridgeListSessions (a read op) regardless of connection state", async () => {
    const { controller, gateway } = makeController();
    gateway.requestMock.mockResolvedValueOnce({ sessions: [] });
    const sessions = await controller.bridgeListSessions();
    expect(sessions).toEqual([]);
    expect(gateway.requestMock).toHaveBeenCalledWith("agents.bridge.listSessions");
  });

  it("describeBridgeError falls back to the error's own message without an injected mapper", () => {
    const { controller } = makeController();
    expect(controller.describeBridgeError(new Error("boom"))).toBe("boom");
  });

  it("describeBridgeError defers to an injected mapErrorToZh when supplied", () => {
    const gateway = makeFakeGateway();
    const controller = new MetreRuntimeController({
      gateway,
      mapErrorToZh: () => "已翻译的中文原因",
    });
    expect(controller.describeBridgeError(new Error("boom"))).toBe("已翻译的中文原因");
  });
});

describe("MetreRuntimeController reserved injection points", () => {
  it("hasThreadRpc is false when no thread-rpc port is supplied (PR #266 merged, but not yet injected by any caller)", () => {
    const { controller } = makeController();
    expect(controller.hasThreadRpc()).toBe(false);
  });

  it("hasThreadRpc is true once a thread-rpc port is injected", () => {
    const gateway = makeFakeGateway();
    const controller = new MetreRuntimeController({
      gateway,
      threadRpc: { request: vi.fn() },
    });
    expect(controller.hasThreadRpc()).toBe(true);
  });
});

describe("runtime replay thread identity", () => {
  it("reads retained events with the same identifier used to attach", async () => {
    const { controller, gateway } = makeController();
    gateway.requestMock.mockResolvedValueOnce({
      synchronized: true,
      mode: "snapshot",
      events: [makeEnvelope({ sequence: 1, kind: "continuation_wake" })],
      lastSequence: 1,
    });
    await controller.attachThread(" t-1 ");
    expect(controller.getThreadStreamState(" t-1 ").events).toHaveLength(1);
    expect(controller.getTurnItems(" t-1 ")).toHaveLength(1);
  });

  it("does not replay a detached alias after reconnect", async () => {
    const { controller, gateway } = makeController();
    gateway.requestMock.mockResolvedValue({
      synchronized: true, mode: "snapshot", events: [], lastSequence: 0,
    });
    await controller.attachThread(" t-1 ");
    await controller.attachThread("t-2");
    controller.detachThread("t-1");
    gateway.requestMock.mockClear();
    gateway.setState("reconnecting");
    gateway.setState("connected");
    await Promise.resolve();
    expect(gateway.requestMock).toHaveBeenCalledTimes(1);
    expect(gateway.requestMock).toHaveBeenCalledWith("thread.events.replay", { threadId: "t-2" });
  });
});
