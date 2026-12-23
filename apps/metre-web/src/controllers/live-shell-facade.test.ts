import { describe, expect, it, vi } from "vitest";
import type { ReactiveControllerHost } from "lit";
import {
  LiveShellFacade,
  createMetreBoardPort,
  createProviderAvailabilityPort,
  mapTransportStatusToBackend,
  toBoardSnapshotView,
  toControllerProviderSnapshot,
  type LiveShellConnectionPort,
  type LiveShellConnectionState,
  type LiveShellRpcPort,
  type MetreBoardSource,
  type ProviderAvailabilitySource,
} from "./live-shell-facade.js";
import type { BoardControllerSchedulerPort } from "./board-controller.js";
import {
  MetreBoardRpcError,
  type MetreBoardSnapshot as TransportBoardSnapshot,
} from "../transport/metre-board-client.js";
import type { ProviderAvailabilitySnapshot as TransportProviderSnapshot } from "../transport/provider-availability-client.js";

type Handler = () => Promise<unknown>;

class FakeRpc implements LiveShellRpcPort {
  readonly calls: Array<{ method: string; params: Readonly<Record<string, unknown>> | undefined }> = [];
  private readonly handlers = new Map<string, Handler>();

  setHandler(method: string, handler: Handler): void {
    this.handlers.set(method, handler);
  }

  callCount(method: string): number {
    return this.calls.filter((call) => call.method === method).length;
  }

  async request(method: string, params?: Readonly<Record<string, unknown>>): Promise<unknown> {
    this.calls.push({ method, params });
    const handler = this.handlers.get(method);
    if (!handler) {
      throw new Error(`FakeRpc: no handler registered for "${method}"`);
    }
    return handler();
  }
}

class FakeConnection implements LiveShellConnectionPort {
  private state: LiveShellConnectionState;
  private readonly listeners = new Set<(state: LiveShellConnectionState) => void>();

  constructor(initial: LiveShellConnectionState = "disconnected") {
    this.state = initial;
  }

  getState(): LiveShellConnectionState {
    return this.state;
  }

  onState(listener: (state: LiveShellConnectionState) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  setState(next: LiveShellConnectionState): void {
    this.state = next;
    for (const listener of this.listeners) {
      listener(next);
    }
  }

  listenerCount(): number {
    return this.listeners.size;
  }
}

class ManualScheduler implements BoardControllerSchedulerPort {
  private nextId = 1;
  private readonly callbacks = new Map<number, () => void>();

  setInterval(fn: () => void, _delayMs: number): unknown {
    const id = this.nextId++;
    this.callbacks.set(id, fn);
    return id;
  }

  clearInterval(handle: unknown): void {
    this.callbacks.delete(handle as number);
  }

  tick(): void {
    for (const fn of Array.from(this.callbacks.values())) {
      fn();
    }
  }

  activeCount(): number {
    return this.callbacks.size;
  }
}

function catalogPayload(): unknown {
  return {
    items: [
      { provider: "claude", status: "ready" },
      { provider: "codex", status: "not_installed" },
    ],
  };
}

function boardSnapshotPayload(lastSequence: number): unknown {
  return {
    generatedAt: lastSequence * 1000,
    rawCount: lastSequence,
    lastSequence,
    usage: { inputTokens: 100, outputTokens: 50, totalTokens: 150, points: 2 },
    voices: [
      {
        threadId: "t-done",
        parentThreadId: null,
        title: "已完成声部",
        model: "m1",
        external: false,
        provider: null,
        mark: "done",
        status: "idle",
        doing: false,
        startedAt: 100,
        endedAt: 200,
        requestAt: 100,
        usage: { inputTokens: 40, outputTokens: 20, totalTokens: 60, points: 1 },
      },
      {
        threadId: "t-wait",
        parentThreadId: null,
        title: "外部待批声部",
        model: "m2",
        external: true,
        provider: "ext",
        mark: "wait",
        status: "waiting",
        doing: true,
        startedAt: 150,
        endedAt: null,
        requestAt: 150,
        usage: { inputTokens: 60, outputTokens: 30, totalTokens: 90, points: 1 },
      },
    ],
    plan: [
      { id: "p1", text: "第一步", state: "done" },
      { id: "p2", text: "第二步", state: "active" },
      { id: "p3", text: "第三步", state: "stuck" },
    ],
    pending: [
      {
        id: "req-1",
        threadId: "t-wait",
        source: "approval",
        summary: "执行脚本",
        createdAt: 160,
      },
    ],
    changes: [],
    measures: [],
    errors: [],
  };
}

async function flushMicrotasks(): Promise<void> {
  for (let i = 0; i < 12; i += 1) {
    await Promise.resolve();
  }
}

describe("provider availability port adapter", () => {
  it("maps every #330 transport status to #333 backend status", () => {
    expect(mapTransportStatusToBackend("ready")).toBe("available");
    expect(mapTransportStatusToBackend("not_logged_in")).toBe("needs-login");
    expect(mapTransportStatusToBackend("not_installed")).toBe("not-installed");
    expect(mapTransportStatusToBackend("unknown")).toBe("unavailable");
  });

  it("carries a transport snapshot's models and capabilities through unchanged", () => {
    const withCapabilities: TransportProviderSnapshot = {
      provider: "claude",
      status: "ready",
      displayName: "Claude", available: true, version: null, subscriptionBadgeZh: "", statusLabelZh: "", guidanceZh: null,
      checkedAt: 1,
      models: ["claude-opus-5-5"],
      capabilities: {
        supportsEffort: false,
        supportsInterject: true,
        supportsModelSelection: true,
        supportsApproval: true,
      },
    };
    const projected = toControllerProviderSnapshot(withCapabilities);
    expect(projected.models).toEqual(["claude-opus-5-5"]);
    expect(projected.capabilities).toEqual({
      supportsEffort: false,
      supportsInterject: true,
      supportsModelSelection: true,
      supportsApproval: true,
    });

    const withoutCapabilities: TransportProviderSnapshot = {
      provider: "codex",
      status: "not_logged_in",
      displayName: "Codex", available: false, version: null, subscriptionBadgeZh: "", statusLabelZh: "", guidanceZh: null,
      checkedAt: 1,
      models: [],
      capabilities: null,
    };
    const degraded = toControllerProviderSnapshot(withoutCapabilities);
    expect(degraded.models).toEqual([]);
    expect(degraded.capabilities).toBeNull();
  });

  it("adapts catalog and single-provider lookups through ProviderAvailabilitySource", async () => {
    const items: TransportProviderSnapshot[] = [
      { provider: "claude", status: "ready", checkedAt: 1, displayName: "x", available: true, version: null, subscriptionBadgeZh: "", statusLabelZh: "", guidanceZh: null, models: [], capabilities: null },
      { provider: "codex", status: "not_logged_in", checkedAt: 1, displayName: "x", available: true, version: null, subscriptionBadgeZh: "", statusLabelZh: "", guidanceZh: null, models: [], capabilities: null },
    ];
    const source: ProviderAvailabilitySource = {
      getCatalog: async () => items,
      getProviderAvailability: async () => items[1]!,
    };
    const port = createProviderAvailabilityPort(source);
    expect(await port.listProviders()).toEqual([
      toControllerProviderSnapshot(items[0]!),
      toControllerProviderSnapshot(items[1]!),
    ]);
    expect(await port.getProviderStatus("codex")).toEqual({
      provider: "codex",
      status: "needs-login",
      models: [],
      capabilities: null,
    });
  });
});

describe("metre board port adapter (#332 -> #342)", () => {
  it("projects plan states and classifies MetreBoardRpcError kinds cleanly", async () => {
    const transportSnapshot = boardSnapshotPayload(7) as TransportBoardSnapshot;
    const projected = toBoardSnapshotView(transportSnapshot);
    expect(projected.plan.map((p) => p.state)).toEqual(["completed", "in_progress", "pending"]);

    const lockedSource: MetreBoardSource = {
      getSnapshot: async () => {
        throw new MetreBoardRpcError("locked", "需先输入开发者密码解锁");
      },
      getPendingCount: async () => {
        throw new MetreBoardRpcError("not_supported", "旧内核不支持");
      },
      getExternalVoices: async () => {
        throw new MetreBoardRpcError("invalid_payload", "响应格式异常");
      },
    };
    const port = createMetreBoardPort(lockedSource, { now: () => 500 });
    expect(await port.fetchSnapshot()).toEqual({
      ok: false,
      reason: "locked",
      messageZh: "需先输入开发者密码解锁",
    });
    expect(await port.fetchPendingCount()).toEqual({
      ok: false,
      reason: "unsupported",
      messageZh: "旧内核不支持",
    });
    expect(await port.fetchExternalVoices()).toEqual({
      ok: false,
      reason: "invalid_payload",
      messageZh: "响应格式异常",
    });
  });

  it("waits for the initial handshake before reading any board data", async () => {
    const connection = new FakeConnection("connecting");
    const source = {
      getSnapshot: vi.fn(async () => boardSnapshotPayload(1) as TransportBoardSnapshot),
      getPendingCount: vi.fn(async () => 2),
      getExternalVoices: vi.fn(async () => []),
    };
    const port = createMetreBoardPort(source, { connection });
    const readBoard = () => Promise.all([
      port.fetchSnapshot(),
      port.fetchPendingCount(),
      port.fetchExternalVoices(),
    ]);

    const offline = await readBoard();
    for (const read of Object.values(source)) {
      expect(read).not.toHaveBeenCalled();
    }
    for (const result of offline) {
      expect(result).toMatchObject({ ok: false, reason: "error", messageZh: "网关未连接" });
    }

    connection.setState("connected");
    const online = await readBoard();
    expect(online.every((result) => result.ok)).toBe(true);
    for (const read of Object.values(source)) {
      expect(read).toHaveBeenCalledOnce();
    }
  });

  it("short-circuits to typed offline failure when connection is disconnected", async () => {
    const conn = new FakeConnection("disconnected");
    const getSnapshot = vi.fn(async () => boardSnapshotPayload(1) as TransportBoardSnapshot);
    const source: MetreBoardSource = {
      getSnapshot,
      getPendingCount: async () => 0,
      getExternalVoices: async () => [],
    };
    const port = createMetreBoardPort(source, { connection: conn });
    const res = await port.fetchSnapshot();
    expect(res.ok).toBe(false);
    expect(getSnapshot).not.toHaveBeenCalled();
  });
});

describe("LiveShellFacade composition over #333 and #342", () => {
  it("stays loading before first connect, then refreshes both composed controllers on connected", async () => {
    const rpc = new FakeRpc();
    rpc.setHandler("agents.bridge.catalog", async () => catalogPayload());
    rpc.setHandler("metre.board.snapshot", async () => boardSnapshotPayload(3));
    const conn = new FakeConnection("disconnected");
    const scheduler = new ManualScheduler();
    const hostUpdates = vi.fn();
    const host: ReactiveControllerHost = {
      addController: () => {},
      removeController: () => {},
      requestUpdate: hostUpdates,
      updateComplete: Promise.resolve(true),
    };

    const facade = new LiveShellFacade({
      rpc,
      connection: conn,
      host,
      now: () => 10_000,
      boardScheduler: scheduler,
    });
    const boardStates: string[] = [];
    facade.onBoardStateChange((state) => boardStates.push(state.status));

    facade.hostConnected();
    await flushMicrotasks();
    expect(facade.getBoardState().status).toBe("loading");
    expect(rpc.callCount("metre.board.snapshot")).toBe(0);

    conn.setState("connected");
    await flushMicrotasks();

    expect(facade.getBoardState().status).toBe("ready");
    expect(facade.getBoardState().snapshot?.lastSequence).toBe(3);
    expect(facade.getTotalPendingCount()).toBe(1);
    expect(facade.getFilteredVoices().map((v) => v.threadId)).toEqual(["t-wait", "t-done"]);
    expect(facade.getProviderState().loadState).toBe("ready");
    expect(facade.getProviderMenuEntries().length).toBeGreaterThan(0);
    expect(boardStates).toContain("ready");
    expect(hostUpdates).toHaveBeenCalled();
    expect(scheduler.activeCount()).toBe(1);

    facade.setExternalOnly(true);
    expect(facade.getFilteredVoices().map((v) => v.threadId)).toEqual(["t-wait"]);
    facade.setOnlyPending(true);
    expect(facade.getFilteredVoices().map((v) => v.threadId)).toEqual(["t-wait"]);

    facade.dispose();
    expect(scheduler.activeCount()).toBe(0);
    expect(conn.listenerCount()).toBe(0);
  });

  it("discards the first snapshot if it arrives offline and reads again on reconnect", async () => {
    const rpc = new FakeRpc();
    const conn = new FakeConnection("connected");
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => {
      finish = resolve;
    });
    rpc.setHandler("agents.bridge.catalog", async () => catalogPayload());
    rpc.setHandler("metre.board.snapshot", async () => {
      await pending;
      return boardSnapshotPayload(41);
    });
    const facade = new LiveShellFacade({ rpc, connection: conn, boardScheduler: new ManualScheduler() });
    facade.hostConnected();
    await flushMicrotasks();
    expect(rpc.callCount("metre.board.snapshot")).toBe(1);
    conn.setState("disconnected");
    finish();
    await flushMicrotasks();
    expect(facade.getBoardState()).toMatchObject({ status: "error", snapshot: null });

    rpc.setHandler("metre.board.snapshot", async () => boardSnapshotPayload(42));
    conn.setState("connected");
    await flushMicrotasks();
    expect(facade.getBoardState().snapshot?.lastSequence).toBe(42);
    facade.dispose();
  });

  it("degrades ready board to stale preserving snapshot on disconnect, and recovers on reconnect", async () => {
    let seq = 1;
    const rpc = new FakeRpc();
    rpc.setHandler("agents.bridge.catalog", async () => catalogPayload());
    rpc.setHandler("metre.board.snapshot", async () => boardSnapshotPayload(seq++));
    const conn = new FakeConnection("connected");
    const scheduler = new ManualScheduler();

    const facade = new LiveShellFacade({
      rpc,
      connection: conn,
      boardScheduler: scheduler,
      now: () => 20_000,
    });
    facade.hostConnected();
    await flushMicrotasks();
    expect(facade.getBoardState().status).toBe("ready");
    expect(facade.getBoardState().snapshot?.lastSequence).toBe(1);

    conn.setState("disconnected");
    await flushMicrotasks();
    expect(facade.getBoardState().status).toBe("stale");
    expect(facade.getBoardState().snapshot?.lastSequence).toBe(1);

    conn.setState("connected");
    await flushMicrotasks();
    expect(facade.getBoardState().status).toBe("ready");
    expect(facade.getBoardState().snapshot?.lastSequence).toBe(2);

    facade.dispose();
  });

  it("clears snapshot on Metre locked rejection and never downgrades locked back to stale on disconnect", async () => {
    let locked = false;
    const rpc = new FakeRpc();
    rpc.setHandler("agents.bridge.catalog", async () => catalogPayload());
    rpc.setHandler("metre.board.snapshot", async () => {
      if (locked) {
        throw new Error("正式版中 Metre 需要先输入开发者密码解锁");
      }
      return boardSnapshotPayload(4);
    });
    const conn = new FakeConnection("connected");
    const scheduler = new ManualScheduler();

    const facade = new LiveShellFacade({ rpc, connection: conn, boardScheduler: scheduler });
    facade.hostConnected();
    await flushMicrotasks();
    expect(facade.getBoardState().snapshot?.lastSequence).toBe(4);

    locked = true;
    await facade.refreshBoard();
    expect(facade.getBoardState().status).toBe("locked");
    expect(facade.getBoardState().snapshot).toBeNull();

    // Connection jitter must not overwrite locked status back to stale.
    conn.setState("reconnecting");
    await flushMicrotasks();
    expect(facade.getBoardState().status).toBe("locked");
    expect(facade.getBoardState().snapshot).toBeNull();

    facade.dispose();
  });

  it("forwards notifyThreadEvent and periodic timer ticks only while connected and alive", async () => {
    let seq = 10;
    const rpc = new FakeRpc();
    rpc.setHandler("agents.bridge.catalog", async () => catalogPayload());
    rpc.setHandler("metre.board.snapshot", async () => boardSnapshotPayload(seq++));
    const conn = new FakeConnection("connected");
    const scheduler = new ManualScheduler();

    const facade = new LiveShellFacade({ rpc, connection: conn, boardScheduler: scheduler });
    facade.hostConnected();
    await flushMicrotasks();
    expect(facade.getBoardState().snapshot?.lastSequence).toBe(10);

    facade.notifyThreadEvent();
    await flushMicrotasks();
    expect(facade.getBoardState().snapshot?.lastSequence).toBe(11);

    scheduler.tick();
    await flushMicrotasks();
    expect(facade.getBoardState().snapshot?.lastSequence).toBe(12);

    facade.dispose();
    const callsAfterDispose = rpc.callCount("metre.board.snapshot");
    facade.notifyThreadEvent();
    await facade.refreshBoard();
    await facade.refreshProviders();
    expect(rpc.callCount("metre.board.snapshot")).toBe(callsAfterDispose);
  });
});

it.each(["reconnecting", "disconnected"] as const)(
  "reads a fresh board after %s even while the old snapshot is pending",
  async (state) => {
    const rpc = new FakeRpc();
    const conn = new FakeConnection("connected");
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => { finish = resolve; });
    rpc.setHandler("agents.bridge.catalog", async () => catalogPayload());
    rpc.setHandler("metre.board.snapshot", async () => {
      await pending;
      return boardSnapshotPayload(41);
    });
    const facade = new LiveShellFacade({ rpc, connection: conn, boardScheduler: new ManualScheduler() });
    facade.hostConnected();
    await flushMicrotasks();
    conn.setState(state);
    rpc.setHandler("metre.board.snapshot", async () => boardSnapshotPayload(42));
    conn.setState("connected");
    await flushMicrotasks();
    const afterReconnect = facade.getBoardState().snapshot?.lastSequence;
    finish();
    await flushMicrotasks();
    expect(facade.getBoardState().snapshot?.lastSequence).toBe(42);
    expect(afterReconnect).toBe(42);
    expect(rpc.callCount("metre.board.snapshot")).toBe(2);
    facade.dispose();
  },
);

it("exposes the resolved board parent before a snapshot and clears it for an empty scope", () => {
  let parentThreadId: string | undefined = "parent";
  const facade = new LiveShellFacade({
    rpc: new FakeRpc(),
    connection: new FakeConnection(),
    resolveBoardScope: () => (parentThreadId ? { parentThreadId } : { threadIds: [] }),
  });
  try {
    expect(facade.getBoardParentThreadId()).toBe("parent");
    parentThreadId = "other-parent";
    expect(facade.getBoardParentThreadId()).toBe("other-parent");
    parentThreadId = undefined;
    expect(facade.getBoardParentThreadId()).toBeNull();
  } finally {
    facade.dispose();
  }
});
