import { describe, expect, it, vi } from "vitest";
import {
  LiveShellFacade,
  createProviderAvailabilityPort,
  mapTransportStatusToBackend,
  toControllerProviderSnapshot,
  type LiveShellConnectionPort,
  type LiveShellConnectionState,
  type LiveShellRpcPort,
  type ProviderAvailabilitySource,
} from "./live-shell-facade.ts";
import type { MetreBoardSnapshot } from "../transport/metre-board-client.ts";
import type { ProviderAvailabilitySnapshot as TransportProviderSnapshot } from "../transport/provider-availability-client.ts";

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
    voices: [],
    plan: [],
    pending: [],
    changes: [],
    measures: [],
    errors: [],
  };
}

interface Deferred<T> {
  readonly promise: Promise<T>;
  resolve(value: T): void;
  reject(error: unknown): void;
}

function defer<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function flush(): Promise<void> {
  // Drains the full microtask queue regardless of how many `await` hops a
  // chain needs (RPC port -> client dedupe wrapper -> error classification
  // -> parse), by yielding to a zero-delay macrotask -- a fixed microtask
  // tick count is brittle to that depth changing.
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
}

function makeFacade(rpc: FakeRpc, connection: FakeConnection): LiveShellFacade {
  return new LiveShellFacade({ rpc, connection });
}

describe("live-shell-facade pure projections", () => {
  it("maps every transport provider status to the controller's backend status 1:1", () => {
    expect(mapTransportStatusToBackend("ready")).toBe("available");
    expect(mapTransportStatusToBackend("not_logged_in")).toBe("needs-login");
    expect(mapTransportStatusToBackend("not_installed")).toBe("not-installed");
    expect(mapTransportStatusToBackend("unknown")).toBe("unavailable");
  });

  it("projects a transport snapshot down to just provider + mapped status", () => {
    const snapshot: TransportProviderSnapshot = {
      provider: "claude",
      displayName: "Claude Code",
      status: "not_logged_in",
      available: false,
      version: null,
      subscriptionBadgeZh: "用你自己的订阅",
      statusLabelZh: "未登录",
      guidanceZh: "请登录",
      checkedAt: 123,
    };
    expect(toControllerProviderSnapshot(snapshot)).toEqual({ provider: "claude", status: "needs-login" });
  });
});

describe("live-shell-facade provider-availability port adapter", () => {
  function fakeSource(
    catalog: readonly TransportProviderSnapshot[],
  ): ProviderAvailabilitySource & { statusCalls: string[] } {
    const statusCalls: string[] = [];
    return {
      statusCalls,
      async getCatalog() {
        return catalog;
      },
      async getProviderAvailability(provider) {
        statusCalls.push(provider);
        const found = catalog.find((entry) => entry.provider === provider);
        if (!found) {
          throw new Error("not found");
        }
        return found;
      },
    };
  }

  const SNAPSHOT: TransportProviderSnapshot = {
    provider: "codex",
    displayName: "Codex",
    status: "ready",
    available: true,
    version: null,
    subscriptionBadgeZh: "用你自己的订阅",
    statusLabelZh: "可用",
    guidanceZh: null,
    checkedAt: 1,
  };

  it("adapts listProviders() to the mapped catalog shape", async () => {
    const port = createProviderAvailabilityPort(fakeSource([SNAPSHOT]));
    await expect(port.listProviders()).resolves.toEqual([{ provider: "codex", status: "available" }]);
  });

  it("adapts getProviderStatus(provider) to one mapped snapshot", async () => {
    const source = fakeSource([SNAPSHOT]);
    const port = createProviderAvailabilityPort(source);
    await expect(port.getProviderStatus("codex")).resolves.toEqual({ provider: "codex", status: "available" });
    expect(source.statusCalls).toEqual(["codex"]);
  });
});

describe("live-shell-facade connection-driven refresh", () => {
  it("triggers a provider-availability and board refresh once already connected on hostConnected", async () => {
    const rpc = new FakeRpc();
    rpc.setHandler("agents.bridge.catalog", async () => catalogPayload());
    rpc.setHandler("metre.board.snapshot", async () => boardSnapshotPayload(1));
    const connection = new FakeConnection("connected");
    const facade = makeFacade(rpc, connection);

    facade.hostConnected();
    await flush();

    expect(facade.getProviderState().loadState).toBe("ready");
    expect(facade.getProviderMenuEntries().map((entry) => entry.provider)).toEqual(["claude", "codex"]);
    expect(facade.getBoardState().loadState).toBe("ready");
    expect(facade.getBoardState().snapshot?.lastSequence).toBe(1);

    facade.hostDisconnected();
  });

  it("does not fetch anything on hostConnected while still disconnected", async () => {
    const rpc = new FakeRpc();
    const connection = new FakeConnection("disconnected");
    const facade = makeFacade(rpc, connection);

    facade.hostConnected();
    await flush();

    expect(rpc.calls).toEqual([]);
    expect(facade.getBoardState().loadState).toBe("loading");

    facade.hostDisconnected();
  });

  it("fetches on the connected transition fired after hostConnected", async () => {
    const rpc = new FakeRpc();
    rpc.setHandler("agents.bridge.catalog", async () => catalogPayload());
    rpc.setHandler("metre.board.snapshot", async () => boardSnapshotPayload(2));
    const connection = new FakeConnection("disconnected");
    const facade = makeFacade(rpc, connection);
    facade.hostConnected();
    await flush();

    connection.setState("connected");
    await flush();

    expect(facade.getBoardState().snapshot?.lastSequence).toBe(2);
    facade.hostDisconnected();
  });
});

describe("live-shell-facade 断连保旧 (disconnect preserves the last snapshot, marked stale)", () => {
  async function connectedFacadeWithSnapshot(): Promise<{
    rpc: FakeRpc;
    connection: FakeConnection;
    facade: LiveShellFacade;
  }> {
    const rpc = new FakeRpc();
    rpc.setHandler("agents.bridge.catalog", async () => catalogPayload());
    rpc.setHandler("metre.board.snapshot", async () => boardSnapshotPayload(7));
    const connection = new FakeConnection("connected");
    const facade = makeFacade(rpc, connection);
    facade.hostConnected();
    await flush();
    expect(facade.getBoardState().loadState).toBe("ready");
    return { rpc, connection, facade };
  }

  it("marks the board stale on disconnected without clearing the last snapshot", async () => {
    const { connection, facade } = await connectedFacadeWithSnapshot();

    connection.setState("disconnected");
    await flush();

    const state = facade.getBoardState();
    expect(state.loadState).toBe("stale");
    expect(state.snapshot?.lastSequence).toBe(7);
    facade.hostDisconnected();
  });

  it("marks the board stale on reconnecting without clearing the last snapshot", async () => {
    const { connection, facade } = await connectedFacadeWithSnapshot();

    connection.setState("reconnecting");
    await flush();

    const state = facade.getBoardState();
    expect(state.loadState).toBe("stale");
    expect(state.snapshot?.lastSequence).toBe(7);
    facade.hostDisconnected();
  });

  it("notifies board listeners of the stale transition", async () => {
    const { connection, facade } = await connectedFacadeWithSnapshot();
    const listener = vi.fn();
    facade.onBoardStateChange(listener);

    connection.setState("disconnected");
    await flush();

    expect(listener).toHaveBeenCalledWith(expect.objectContaining({ loadState: "stale" }));
    facade.hostDisconnected();
  });
});

describe("live-shell-facade 锁定清空 (a locked response clears the snapshot immediately)", () => {
  it("clears a previously-ready snapshot the moment the board RPC reports Metre is locked", async () => {
    const rpc = new FakeRpc();
    rpc.setHandler("agents.bridge.catalog", async () => catalogPayload());
    rpc.setHandler("metre.board.snapshot", async () => boardSnapshotPayload(9));
    const connection = new FakeConnection("connected");
    const facade = makeFacade(rpc, connection);
    facade.hostConnected();
    await flush();
    expect(facade.getBoardState().snapshot?.lastSequence).toBe(9);

    rpc.setHandler("metre.board.snapshot", async () => {
      throw new Error("请输入开发者密码解锁后再试");
    });
    await facade.refreshBoard();

    const state = facade.getBoardState();
    expect(state.loadState).toBe("locked");
    expect(state.snapshot).toBeNull();
    facade.hostDisconnected();
  });

  it("keeps the locked state through a subsequent disconnect instead of downgrading it to stale", async () => {
    const rpc = new FakeRpc();
    rpc.setHandler("agents.bridge.catalog", async () => catalogPayload());
    rpc.setHandler("metre.board.snapshot", async () => {
      throw new Error("请输入开发者密码解锁后再试");
    });
    const connection = new FakeConnection("connected");
    const facade = makeFacade(rpc, connection);
    facade.hostConnected();
    await flush();
    expect(facade.getBoardState().loadState).toBe("locked");

    connection.setState("disconnected");
    await flush();

    expect(facade.getBoardState().loadState).toBe("locked");
    facade.hostDisconnected();
  });
});

describe("live-shell-facade 旧网关降级 (a legacy gateway without the board RPC degrades cleanly)", () => {
  it("degrades to unsupported when the gateway rejects the board RPC as an unknown method", async () => {
    const rpc = new FakeRpc();
    rpc.setHandler("agents.bridge.catalog", async () => catalogPayload());
    rpc.setHandler("metre.board.snapshot", async () => {
      throw new Error("unknown method: metre.board.snapshot");
    });
    const connection = new FakeConnection("connected");
    const facade = makeFacade(rpc, connection);

    facade.hostConnected();
    await flush();

    const state = facade.getBoardState();
    expect(state.loadState).toBe("unsupported");
    expect(state.snapshot).toBeNull();
    facade.hostDisconnected();
  });

  it("falls back to a generic error state (not unsupported/locked) for any other failure", async () => {
    const rpc = new FakeRpc();
    rpc.setHandler("agents.bridge.catalog", async () => catalogPayload());
    rpc.setHandler("metre.board.snapshot", async () => {
      throw new Error("boom");
    });
    const connection = new FakeConnection("connected");
    const facade = makeFacade(rpc, connection);

    facade.hostConnected();
    await flush();

    expect(facade.getBoardState().loadState).toBe("error");
    facade.hostDisconnected();
  });
});

describe("live-shell-facade 刷新防重入闭环 (refresh re-entrancy: dedupe + out-of-order discard)", () => {
  it("shares a single in-flight request across two concurrent refreshBoard() calls", async () => {
    const rpc = new FakeRpc();
    rpc.setHandler("agents.bridge.catalog", async () => catalogPayload());
    const deferredSnapshot = defer<unknown>();
    rpc.setHandler("metre.board.snapshot", async () => deferredSnapshot.promise);
    const connection = new FakeConnection("disconnected");
    const facade = makeFacade(rpc, connection);
    facade.hostConnected();

    const first = facade.refreshBoard();
    const second = facade.refreshBoard();
    expect(rpc.callCount("metre.board.snapshot")).toBe(1);

    deferredSnapshot.resolve(boardSnapshotPayload(5));
    await Promise.all([first, second]);

    expect(rpc.callCount("metre.board.snapshot")).toBe(1);
    expect(facade.getBoardState().snapshot?.lastSequence).toBe(5);
    facade.hostDisconnected();
  });

  it("ignores a refreshBoard() result that resolves after hostDisconnected() was called", async () => {
    const rpc = new FakeRpc();
    const deferredSnapshot = defer<unknown>();
    rpc.setHandler("agents.bridge.catalog", async () => catalogPayload());
    rpc.setHandler("metre.board.snapshot", async () => deferredSnapshot.promise);
    const connection = new FakeConnection("disconnected");
    const facade = makeFacade(rpc, connection);
    facade.hostConnected();

    const refresh = facade.refreshBoard();
    facade.hostDisconnected();
    deferredSnapshot.resolve(boardSnapshotPayload(99));
    await refresh;
    await flush();

    expect(facade.getBoardState().loadState).toBe("loading");
    expect(facade.getBoardState().snapshot).toBeNull();
  });
});

describe("live-shell-facade lifecycle hygiene", () => {
  it("stops listening to the connection port after hostDisconnected()", async () => {
    const rpc = new FakeRpc();
    const connection = new FakeConnection("disconnected");
    const facade = makeFacade(rpc, connection);
    facade.hostConnected();
    expect(connection.listenerCount()).toBe(1);

    facade.hostDisconnected();
    expect(connection.listenerCount()).toBe(0);

    connection.setState("connected");
    await flush();
    expect(rpc.calls).toEqual([]);
  });

  it("re-subscribes cleanly when hostConnected() is called a second time", () => {
    const rpc = new FakeRpc();
    const connection = new FakeConnection("disconnected");
    const facade = makeFacade(rpc, connection);

    facade.hostConnected();
    facade.hostConnected();

    expect(connection.listenerCount()).toBe(1);
    facade.hostDisconnected();
  });

  it("dispose() is an alias for hostDisconnected()", () => {
    const rpc = new FakeRpc();
    const connection = new FakeConnection("disconnected");
    const facade = makeFacade(rpc, connection);
    facade.hostConnected();

    facade.dispose();

    expect(connection.listenerCount()).toBe(0);
  });
});

describe("live-shell-facade hygiene", () => {
  it("passes a typed board snapshot through to the view-facing state unchanged", async () => {
    const rpc = new FakeRpc();
    rpc.setHandler("agents.bridge.catalog", async () => catalogPayload());
    rpc.setHandler("metre.board.snapshot", async () => boardSnapshotPayload(42));
    const connection = new FakeConnection("connected");
    const facade = makeFacade(rpc, connection);

    facade.hostConnected();
    await flush();

    const snapshot: MetreBoardSnapshot | null = facade.getBoardState().snapshot;
    expect(snapshot).not.toBeNull();
    expect(snapshot?.generatedAt).toBe(42000);
    facade.hostDisconnected();
  });
});
