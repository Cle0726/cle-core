// K8-3 实时网关全链路集成烟雾测试（严格仅新增本文件，零修改任何生产文件）。
//
// 本测试不对 `../transport/{gateway-client,thread-rpc-client,thread-stream-client,
// bridge-client}.ts`、`../state/{session-tree-store,thread-store,connection-state,
// app-view-model}.ts` 做任何模块级 mock 替换 —— 全部使用真实类/真实纯函数。唯一的
// 替身是一个内存版 `GatewaySocket`（`FakeSocket`）与一个手动可控的 `Scheduler`
// （`ManualScheduler`），分别顶替浏览器原生 `WebSocket` 与 `setTimeout`/`clearTimeout`，
// 这正是 `gateway-client.ts` 自身设计的依赖注入测试缝（见其 `GatewaySocket`/
// `GatewaySocketFactory`/`Scheduler` 接口与 `gateway-client.test.ts` 的 `fakeSocket()`）。
//
// 覆盖协调者派单的四个场景（另加场景 5：排队消息与网关写链路联动）：
//   1. 握手连接 → `sessions.list` + `thread.events.replay`（snapshot）→ 会话树与主
//      时间线正确初始化 → `AppViewModel` 正确投影；
//   2. 实时推送 `thread.event` 流式增量（含乱序 / 重复 `sequence` 去重）→ 正确推进
//      `lastSequence` 并补齐缺口；
//   3. `agents.bridge.start` / `sendTurn` / `respondApproval` 闭环，以及断连态下写
//      操作立即以中文原因拒收（不吞、不排队）；
//   4. 模拟断线重连 → 网关连接态切 `reconnecting`（并驱动 `connection-state.ts` 的
//      纯投影同步切换）→ 恢复后按 `lastSequence` 走 delta 回放无缝补齐缺口。
//
// 集成过程中未发现传输层/状态层之间存在契约冲突或边界 bug——四条链路（
// `GatewayClient` → `ThreadRpcClient`/`ThreadStreamClient`/`AgentsBridgeClient` →
// `SessionTreeStore`/`ThreadStore`/`AppViewModel`）按各自既有文档契约组合时行为一致，
// 故本单不涉及任何生产代码改动。

import { describe, expect, it } from "vitest";
import {
  GatewayClient,
  type GatewayConnectionState,
  type GatewaySocket,
  type GatewaySocketFactory,
  type Scheduler,
} from "../transport/gateway-client.ts";
import { ThreadRpcClient, ThreadRpcRequestError } from "../transport/thread-rpc-client.ts";
import { ThreadStreamClient } from "../transport/thread-stream-client.ts";
import { AgentsBridgeClient, BridgeRequestError } from "../transport/bridge-client.ts";
import type { PendingRequestRecord, SessionRow, SessionsListResult, ThreadEventEnvelope } from "../transport/rpc-types.ts";
import {
  canSteerQueueItem,
  editQueueItem,
  removeFromQueue,
  reorderQueue,
  visibleQueueItems,
  type ComposerQueueItem,
} from "../state/composer-queue-store.ts";
import { buildSessionTree, filterSessionTree, type SessionFilter } from "../state/session-tree-store.ts";
import { projectTurnItems, type ThreadTurnItem } from "../state/thread-store.ts";
import {
  INITIAL_CONNECTION_MODEL,
  canManualRetry,
  goOnline,
  startReconnecting,
  writeGuard,
} from "../state/connection-state.ts";
import { buildAppViewModel, type MetreAppViewModel } from "../state/app-view-model.ts";
import { EMPTY_PIN_BAR_STATE } from "../components/pin-bar/pin-bar-store.ts";
import { EMPTY_TOAST_QUEUE_STATE } from "../components/toast/toast-queue-store.ts";
import { INITIAL_MEMORY_EDIT_STATE } from "../components/memory-editor/memory-editor-state.ts";
import { IDLE_SIDE_ASK_STATE } from "../components/assist/side-ask-store.ts";
import { NO_QUOTED_REPLY } from "../components/assist/quote-reply-store.ts";

const THREAD_ID = "agent:main:main";

const SESSION_ROWS: readonly SessionRow[] = [
  { key: THREAD_ID, label: "主会话", updatedAt: 1000, hasActiveRun: true },
  { key: `${THREAD_ID}:subagent:1`, label: "子代理 A", updatedAt: 900, spawnedBy: THREAD_ID },
];

// ---------------------------------------------------------------------------
// Manual scheduler: lets a test fire a scheduled callback deterministically
// instead of racing real timers.
// ---------------------------------------------------------------------------

interface ManualScheduler {
  readonly scheduler: Scheduler;
  readonly delays: number[];
  fireLatest(): void;
}

function createManualScheduler(): ManualScheduler {
  let nextHandle = 1;
  const pending = new Map<number, () => void>();
  const delays: number[] = [];
  const scheduler: Scheduler = {
    setTimeout(fn: () => void, delay: number) {
      const handle = nextHandle++;
      pending.set(handle, fn);
      delays.push(delay);
      return handle;
    },
    clearTimeout(handle: unknown) {
      pending.delete(handle as number);
    },
  };
  return {
    scheduler,
    delays,
    fireLatest() {
      const handles = [...pending.keys()];
      const handle = handles.at(-1);
      if (handle === undefined) {
        return;
      }
      const fn = pending.get(handle);
      pending.delete(handle);
      fn?.();
    },
  };
}

// ---------------------------------------------------------------------------
// In-memory fake WebSocket: same consumer-facing shape `GatewayClient` is
// built against (`GatewaySocket`), with every sent frame routed to a
// request-handler map so the "server side" can respond synchronously.
// ---------------------------------------------------------------------------

interface FakeSocketHandle {
  readonly socket: GatewaySocket;
  readonly sent: readonly string[];
  fire(type: string, event?: { readonly data?: unknown }): void;
}

function createFakeSocket(onSend: (frame: Record<string, unknown>) => void): FakeSocketHandle {
  const listenersByType = new Map<string, Array<(event?: { readonly data?: unknown }) => void>>();
  const sent: string[] = [];
  let readyState = 1;

  function fire(type: string, event?: { readonly data?: unknown }): void {
    for (const listener of listenersByType.get(type) ?? []) {
      listener(event);
    }
  }

  const socket: GatewaySocket = {
    get readyState() {
      return readyState;
    },
    send(data: string) {
      sent.push(data);
      onSend(JSON.parse(data) as Record<string, unknown>);
    },
    close() {
      readyState = 3;
    },
    addEventListener(type, listener) {
      const list = listenersByType.get(type) ?? [];
      list.push(listener);
      listenersByType.set(type, list);
    },
  };

  return { socket, sent, fire };
}

type RequestHandler = (params: Readonly<Record<string, unknown>> | undefined) => unknown;

/**
 * Wires one real `GatewayClient` to a fake in-memory socket, then layers the
 * three real transport clients (`ThreadRpcClient`, `ThreadStreamClient`,
 * `AgentsBridgeClient`) on top of it exactly as production code would --
 * each receiving the gateway client itself as its `rpc`/`BridgeRpc`/`ThreadRpc`
 * port, since `GatewayClient.request()` already matches that shape.
 */
class LiveGatewayHarness {
  readonly gateway: GatewayClient;
  readonly threadRpc: ThreadRpcClient;
  readonly threadStream: ThreadStreamClient;
  readonly bridge: AgentsBridgeClient;
  readonly delays: readonly number[];

  private readonly manualScheduler: ManualScheduler;
  private readonly requestHandlers = new Map<string, RequestHandler>();
  private activeSocket: FakeSocketHandle | null = null;
  private connectCount = 0;

  constructor() {
    this.manualScheduler = createManualScheduler();
    this.delays = this.manualScheduler.delays;

    const factory: GatewaySocketFactory = {
      connect: () => {
        this.connectCount += 1;
        const handle = createFakeSocket((frame) => this.handleSentFrame(frame));
        this.activeSocket = handle;
        return handle.socket;
      },
    };

    this.gateway = new GatewayClient({
      socketFactory: factory,
      scheduler: this.manualScheduler.scheduler,
      url: "wss://fake-gateway.local/ws",
      reconnectBaseDelayMs: 50,
      reconnectMaxDelayMs: 200,
    });

    const rpcPort = {
      request: (method: string, params?: Readonly<Record<string, unknown>>) =>
        this.gateway.request(method, params ?? {}),
    };

    this.threadRpc = new ThreadRpcClient({ rpc: rpcPort, getConnectionState: () => this.gateway.getState() });
    this.threadStream = new ThreadStreamClient({ rpc: rpcPort });
    this.bridge = new AgentsBridgeClient({ rpc: rpcPort, getConnectionState: () => this.gateway.getState() });

    // Mirrors how a real controller feeds live push frames into the
    // per-thread reconciliation layer.
    this.gateway.onThreadEvent((envelope) => {
      this.threadStream.ingestLive(envelope);
    });
  }

  onRequest(method: string, handler: RequestHandler): void {
    this.requestHandlers.set(method, handler);
  }

  private handleSentFrame(frame: Record<string, unknown>): void {
    if (frame.type !== "req") {
      return;
    }
    const id = frame.id as string;
    if (id.startsWith("connect-")) {
      this.gateway.handleFrame({ type: "res", id, ok: true, payload: { type: "hello-ok", protocol: 4 } });
      return;
    }
    const method = frame.method as string;
    const handler = this.requestHandlers.get(method);
    if (!handler) {
      this.gateway.handleFrame({
        type: "res",
        id,
        ok: false,
        error: { message: `no handler registered for ${method}` },
      });
      return;
    }
    try {
      const payload = handler(frame.params as Readonly<Record<string, unknown>> | undefined);
      this.gateway.handleFrame({ type: "res", id, ok: true, payload });
    } catch (error) {
      this.gateway.handleFrame({
        type: "res",
        id,
        ok: false,
        error: { message: error instanceof Error ? error.message : String(error) },
      });
    }
  }

  /** The fake socket currently backing the gateway's live/pending connection attempt. */
  get currentSocket(): FakeSocketHandle {
    if (!this.activeSocket) {
      throw new Error("live-gateway-smoke harness: no socket connection attempt yet");
    }
    return this.activeSocket;
  }

  /** Starts the client and completes the connect.challenge -> hello-ok handshake on the current socket. */
  handshakeCurrentSocket(): void {
    const socket = this.currentSocket;
    socket.fire("open");
    this.gateway.handleFrame({
      type: "event",
      event: "connect.challenge",
      payload: { nonce: `nonce-${this.connectCount}` },
    });
  }

  /** `start()` plus the initial handshake, for the common "already online" scenario setup. */
  connectAndHandshake(): void {
    this.gateway.start();
    this.handshakeCurrentSocket();
  }

  /** Delivers one `thread.event` push frame as if it just arrived live from the gateway. */
  pushThreadEvent(envelope: ThreadEventEnvelope): void {
    this.gateway.handleFrame({ type: "event", event: "thread.event", payload: envelope });
  }

  /** Simulates the server dropping the connection without the client having asked to close. */
  disconnectAbruptly(): void {
    this.currentSocket.fire("close");
  }

  /** Fires the most recently scheduled reconnect timer, as if its backoff delay had elapsed. */
  fireReconnectTimer(): void {
    this.manualScheduler.fireLatest();
  }
}

/** Awaits a handful of microtask turns so fire-and-forget async chains (e.g. `ingestLive`'s gap-triggered `sync()`) settle before assertions. */
async function flushAsync(turns = 5): Promise<void> {
  for (let i = 0; i < turns; i += 1) {
    await Promise.resolve();
  }
}

interface SnapshotOverrides {
  readonly connection: GatewayConnectionState;
  readonly sessions: readonly SessionRow[];
  readonly sessionFilter?: SessionFilter;
  readonly selectedKey: string | null;
  readonly timelineItems: readonly ThreadTurnItem[];
  readonly scoreEvents?: readonly ThreadEventEnvelope[];
  readonly ownPendingRecords?: readonly PendingRequestRecord[];
  readonly descendantPendingRecords?: readonly PendingRequestRecord[];
}

/** Assembles a minimal-but-real `AppViewModelInput`, reusing the already-merged K8-3 constants for every section this smoke test doesn't exercise directly. */
function buildSnapshot(overrides: SnapshotOverrides): MetreAppViewModel {
  return buildAppViewModel({
    connection: overrides.connection,
    lockStatus: null,
    sessions: overrides.sessions,
    sessionFilter: overrides.sessionFilter ?? "all",
    selectedKey: overrides.selectedKey,
    timelineItems: overrides.timelineItems,
    pinBar: EMPTY_PIN_BAR_STATE,
    homeStage: null,
    recapBar: null,
    composerQueueItems: [],
    quotedReply: NO_QUOTED_REPLY,
    scoreEvents: overrides.scoreEvents ?? [],
    diffFiles: [],
    workbench: { tabs: [], activeTabId: null },
    sideAsk: IDLE_SIDE_ASK_STATE,
    memoryItems: [],
    memoryEdit: INITIAL_MEMORY_EDIT_STATE,
    sidePanelLayout: { mode: "dock", panelWidth: 360 },
    ownPendingRecords: overrides.ownPendingRecords ?? [],
    descendantPendingRecords: overrides.descendantPendingRecords ?? [],
    toastQueue: EMPTY_TOAST_QUEUE_STATE,
  });
}

// ---------------------------------------------------------------------------
// 场景 1：握手连接 -> sessions.list + thread.events.replay snapshot 初始化
// ---------------------------------------------------------------------------

describe("场景1：握手连接后 sessions.list + thread.events.replay(snapshot) 正确初始化会话树与主时间线", () => {
  it("连接成功、会话树含子会话、主时间线按 sequence 排序，并正确投影进 AppViewModel", async () => {
    const harness = new LiveGatewayHarness();
    harness.onRequest("sessions.list", () => ({ sessions: SESSION_ROWS }) satisfies SessionsListResult);

    const snapshotEvents: ThreadEventEnvelope[] = [
      { sequence: 1, threadId: THREAD_ID, kind: "message.created", payload: { text: "你好" } },
      { sequence: 2, threadId: THREAD_ID, kind: "message.updated", payload: { text: "你好，我在" } },
    ];
    harness.onRequest("thread.events.replay", () => ({
      threadId: THREAD_ID,
      mode: "snapshot",
      events: snapshotEvents,
      lastSequence: 2,
      synchronized: true,
    }));

    harness.connectAndHandshake();
    expect(harness.gateway.getState()).toBe("connected");

    const sessionsResult = (await harness.gateway.request("sessions.list", {})) as SessionsListResult;
    expect(sessionsResult.sessions).toHaveLength(2);

    const streamState = await harness.threadStream.sync(THREAD_ID);
    expect(streamState?.synchronized).toBe(true);
    expect(streamState?.lastSequence).toBe(2);

    const tree = filterSessionTree(buildSessionTree(sessionsResult.sessions), "all");
    expect(tree).toHaveLength(1);
    expect(tree[0]?.children).toHaveLength(1);
    expect(tree[0]?.children[0]?.session.key).toBe(`${THREAD_ID}:subagent:1`);

    const turnItems = projectTurnItems(streamState?.events ?? []);
    expect(turnItems.map((item) => item.sequence)).toEqual([1, 2]);

    const viewModel = buildSnapshot({
      connection: harness.gateway.getState(),
      sessions: sessionsResult.sessions,
      selectedKey: THREAD_ID,
      timelineItems: turnItems,
      scoreEvents: streamState?.events ?? [],
    });
    expect(viewModel.sidebar.tree).toHaveLength(1);
    expect(viewModel.session.timeline).toHaveLength(2);
    expect(viewModel.session.hasSelection).toBe(true);
    expect(viewModel.writeDisabled).toBe(false);
    expect(viewModel.locked).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// 场景 2：实时推送 thread.event 流式增量（乱序 / 重复 sequence 去重）
// ---------------------------------------------------------------------------

describe("场景2：实时推送 thread.event 流式增量（含乱序/重复 sequence 去重）正确推进 lastSequence", () => {
  it("重复 sequence 被忽略；越过缺口到达的事件触发追赶回放并无缝补齐", async () => {
    const harness = new LiveGatewayHarness();
    const catalog: readonly ThreadEventEnvelope[] = [
      { sequence: 1, threadId: THREAD_ID, kind: "message.created" },
      { sequence: 2, threadId: THREAD_ID, kind: "message.updated" },
      { sequence: 3, threadId: THREAD_ID, kind: "message.updated" },
      { sequence: 4, threadId: THREAD_ID, kind: "message.updated" },
    ];
    harness.onRequest("thread.events.replay", (params) => {
      const after = (params?.afterSequence as number | undefined) ?? 0;
      const events = catalog.filter((event) => event.sequence > after);
      return {
        threadId: THREAD_ID,
        mode: after > 0 ? "delta" : "snapshot",
        events,
        lastSequence: catalog.at(-1)?.sequence ?? 0,
        synchronized: true,
      };
    });

    harness.connectAndHandshake();
    expect(harness.threadStream.getState(THREAD_ID).lastSequence).toBe(0);

    harness.pushThreadEvent(catalog[0] as ThreadEventEnvelope);
    harness.pushThreadEvent(catalog[1] as ThreadEventEnvelope);
    // Duplicate live delivery of an already-applied sequence must be a no-op.
    harness.pushThreadEvent(catalog[1] as ThreadEventEnvelope);
    expect(harness.threadStream.getState(THREAD_ID).lastSequence).toBe(2);
    expect(harness.threadStream.getState(THREAD_ID).events).toHaveLength(2);

    // seq 4 arrives before seq 3 -- a gap relative to lastSequence (2), which
    // must trigger a catch-up replay rather than silently advancing past 3.
    harness.pushThreadEvent(catalog[3] as ThreadEventEnvelope);
    await flushAsync();

    const healedState = harness.threadStream.getState(THREAD_ID);
    expect(healedState.lastSequence).toBe(4);
    expect(healedState.events.map((event) => event.sequence)).toEqual([1, 2, 3, 4]);

    const turnItems = projectTurnItems(healedState.events);
    expect(turnItems.map((item) => item.sequence)).toEqual([1, 2, 3, 4]);
  });
});

// ---------------------------------------------------------------------------
// 场景 3：agents.bridge 闭环 + 断连态写操作立即拒收
// ---------------------------------------------------------------------------

describe("场景3：agents.bridge.start/sendTurn/respondApproval 闭环，断连态写操作立即以中文原因拒收", () => {
  it("已连接时闭环成功；断连后写操作立即拒收，既不吞掉也不排队转发", async () => {
    const harness = new LiveGatewayHarness();
    const startCalls: unknown[] = [];
    const sendTurnCalls: unknown[] = [];
    const respondCalls: unknown[] = [];

    harness.onRequest("agents.bridge.start", (params) => {
      startCalls.push(params);
      return {
        session: {
          threadId: THREAD_ID,
          provider: "claude",
          providerThreadId: "ext-1",
          status: "open",
          activeTurnId: null,
          pendingRequestIds: [],
          backgroundJobIds: [],
          startedAt: 1000,
          closedAt: null,
        },
      };
    });
    harness.onRequest("agents.bridge.sendTurn", (params) => {
      sendTurnCalls.push(params);
      return { result: { accepted: true } };
    });
    harness.onRequest("agents.bridge.respondApproval", (params) => {
      respondCalls.push(params);
      return { resolution: { threadId: THREAD_ID, requestId: "req-1", decision: "approved" } };
    });

    harness.connectAndHandshake();

    const session = await harness.bridge.start({ threadId: THREAD_ID, provider: "claude" });
    expect(session.providerThreadId).toBe("ext-1");
    expect(session.status).toBe("open");
    expect(startCalls).toHaveLength(1);

    const sendTurnResult = (await harness.bridge.sendTurn({
      threadId: THREAD_ID,
      turnId: "t-1",
      input: "你好",
    })) as { accepted: boolean };
    expect(sendTurnResult.accepted).toBe(true);
    expect(sendTurnCalls).toHaveLength(1);

    const resolution = await harness.bridge.respondApproval({
      threadId: THREAD_ID,
      requestId: "req-1",
      decision: "approved",
    });
    expect(resolution.decision).toBe("approved");
    expect(respondCalls).toHaveLength(1);

    // Server drops the connection; every write must now reject immediately,
    // in Chinese, without ever reaching the transport (not silently
    // swallowed, not queued for later delivery).
    harness.disconnectAbruptly();
    expect(harness.gateway.getState()).toBe("reconnecting");

    await expect(harness.bridge.start({ threadId: THREAD_ID, provider: "claude" })).rejects.toThrow(
      "网关未连接，暂不可执行该操作",
    );
    await expect(harness.bridge.start({ threadId: THREAD_ID, provider: "claude" })).rejects.toBeInstanceOf(
      BridgeRequestError,
    );
    expect(startCalls).toHaveLength(1); // unchanged -- the rejected call never reached the handler.

    await expect(harness.threadRpc.cancelPending(THREAD_ID, "req-9")).rejects.toThrow(
      "网关未连接，暂不可执行该操作",
    );
    await expect(harness.threadRpc.cancelPending(THREAD_ID, "req-9")).rejects.toBeInstanceOf(
      ThreadRpcRequestError,
    );
  });
});

// ---------------------------------------------------------------------------
// 场景 4：模拟断线重连 -> connectionState 切 reconnecting -> 恢复后按
// lastSequence 走 delta 回放无缝补齐缺口
// ---------------------------------------------------------------------------

describe("场景4：断线重连后按 lastSequence 走 delta 回放无缝补齐缺口", () => {
  it("连接态经历 connected -> reconnecting -> connected；重连后的回放把漏掉的事件无缝补齐", async () => {
    const harness = new LiveGatewayHarness();
    const catalog: readonly ThreadEventEnvelope[] = [
      { sequence: 1, threadId: THREAD_ID, kind: "message.created" },
      { sequence: 2, threadId: THREAD_ID, kind: "message.updated" },
      { sequence: 3, threadId: THREAD_ID, kind: "message.updated" },
      { sequence: 4, threadId: THREAD_ID, kind: "message.updated" },
    ];
    harness.onRequest("thread.events.replay", (params) => {
      const after = (params?.afterSequence as number | undefined) ?? 0;
      const events = catalog.filter((event) => event.sequence > after);
      return {
        threadId: THREAD_ID,
        mode: after > 0 ? "delta" : "snapshot",
        events,
        lastSequence: catalog.at(-1)?.sequence ?? 0,
        synchronized: true,
      };
    });

    harness.connectAndHandshake();
    harness.pushThreadEvent(catalog[0] as ThreadEventEnvelope);
    harness.pushThreadEvent(catalog[1] as ThreadEventEnvelope);
    expect(harness.threadStream.getState(THREAD_ID).lastSequence).toBe(2);

    // Drives `connection-state.ts`'s own pure projection off the exact same
    // gateway transitions the real `GatewayClient` emits, so this smoke test
    // exercises that module too rather than only the live-wiring check
    // `app-view-model.ts` uses internally.
    let connectionModel = INITIAL_CONNECTION_MODEL;
    harness.gateway.onState((state) => {
      if (state === "reconnecting") {
        connectionModel = startReconnecting(1, null);
      } else if (state === "connected") {
        connectionModel = goOnline();
      }
    });

    harness.disconnectAbruptly();
    expect(harness.gateway.getState()).toBe("reconnecting");
    expect(connectionModel.status).toBe("reconnecting");
    const guard = writeGuard(connectionModel.status);
    expect(guard.disabled).toBe(true);
    expect(guard.reason).toBe("网关重连中，暂不可写");
    expect(canManualRetry(connectionModel)).toBe(true);

    // Two more events "happened" server-side while this client was offline
    // (seq 3, 4 in `catalog`) -- unreachable until the client reconnects and
    // replays from its last known cursor.
    harness.fireReconnectTimer();
    harness.handshakeCurrentSocket();
    expect(harness.gateway.getState()).toBe("connected");
    expect(connectionModel.status).toBe("online");
    expect(writeGuard(connectionModel.status).disabled).toBe(false);

    const healedState = await harness.threadStream.sync(THREAD_ID);
    expect(healedState?.lastSequence).toBe(4);
    expect(healedState?.events.map((event) => event.sequence)).toEqual([1, 2, 3, 4]);

    const uninterrupted = projectTurnItems(catalog);
    const afterReconnect = projectTurnItems(healedState?.events ?? []);
    expect(afterReconnect).toEqual(uninterrupted);
  });
});

// ---------------------------------------------------------------------------
// 场景 5：排队消息（composer queue）与真实网关写链路联动：
// 排队/重排/编辑/删除不触网；断连态 sendTurn 立即拒收且队列原样保留；
// 重连后按队首顺序逐条经 sendTurn 送达。
// ---------------------------------------------------------------------------

describe("场景5：排队消息在断连期间保留，重连后按队列顺序经网关送达", () => {
  it("队列纯操作不触网；断连写被拒且不丢队列；重连后按序 sendTurn", async () => {
    const harness = new LiveGatewayHarness();
    const sendTurnCalls: Array<Readonly<Record<string, unknown>>> = [];
    harness.onRequest("agents.bridge.sendTurn", (params) => {
      sendTurnCalls.push(params ?? {});
      return { accepted: true };
    });
    harness.connectAndHandshake();

    let queue: readonly ComposerQueueItem[] = [
      { id: "q1", text: "第一条", sessionKey: THREAD_ID },
      { id: "q2", text: "第二条", sessionKey: THREAD_ID },
      { id: "q3", text: "第三条", sessionKey: THREAD_ID },
      { id: "other", text: "别的会话", sessionKey: "agent:main:other" },
    ];
    expect(visibleQueueItems(queue, THREAD_ID).map((item) => item.id)).toEqual(["q1", "q2", "q3"]);

    // 重排 / 编辑 / 删除：纯本地操作，不应产生任何网关写请求。
    queue = reorderQueue(queue, "q3", "up") ?? queue; // q1,q3,q2,other
    expect(reorderQueue(queue, "q1", "up")).toBeNull();
    const edited = editQueueItem(queue, "q2");
    expect(edited?.draftText).toBe("第二条");
    queue = edited?.items ?? queue; // q1,q3,other
    queue = removeFromQueue(queue, "other");
    expect(queue.map((item) => item.id)).toEqual(["q1", "q3"]);
    expect(sendTurnCalls).toHaveLength(0);
    expect(queue.every((item) => canSteerQueueItem(item))).toBe(true);

    // 断连：写操作立即拒收（不吞、不排队转发），本地队列必须原样保留。
    harness.disconnectAbruptly();
    expect(harness.gateway.getState()).toBe("reconnecting");
    const head = queue[0]!;
    await expect(
      harness.bridge.sendTurn({ threadId: THREAD_ID, turnId: `turn-${head.id}`, input: head.text }),
    ).rejects.toBeInstanceOf(BridgeRequestError);
    expect(sendTurnCalls).toHaveLength(0);
    expect(queue.map((item) => item.id)).toEqual(["q1", "q3"]);

    // 重连后按队首顺序逐条送达；送达一条才出队一条。
    harness.fireReconnectTimer();
    harness.handshakeCurrentSocket();
    expect(harness.gateway.getState()).toBe("connected");
    while (queue.length > 0) {
      const next = queue[0]!;
      await harness.bridge.sendTurn({ threadId: THREAD_ID, turnId: `turn-${next.id}`, input: next.text });
      queue = removeFromQueue(queue, next.id);
    }
    expect(sendTurnCalls.map((call) => call.input)).toEqual(["第一条", "第三条"]);
    expect(sendTurnCalls.map((call) => call.turnId)).toEqual(["turn-q1", "turn-q3"]);
    expect(queue).toHaveLength(0);
  });
});
