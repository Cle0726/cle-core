// K8-3/K8-4 实连全链路集成测试：把已合入 main 的 `LiveShellFacade`(#349)、
// `MetreThreadBridge`(`metre-app.ts`)、`ThreadRpcClient`(#356 解锁修复后)、
// `GatewayClient`(#355 握手修复后)、`BoardController`(#342)、
// `ProviderAvailabilityController`(#333) 全部用真实实例串起来打通验证。
//
// 唯一替身：一个内存版 `GatewaySocket`(`FakeSocket`)与两个手动可控的调度器
// (`ManualScheduler`/`ManualIntervalScheduler`)，分别顶替浏览器原生
// `WebSocket` 与 `setTimeout`/`setInterval`——这正是 `gateway-client.ts`/
// `board-controller.ts` 自身设计的依赖注入测试缝（参见 `gateway-client.test.ts`、
// `board-controller.test.ts`、`live-gateway-smoke.test.ts` 的同类写法）。
//
// 零模块级 mock 替换、零 any、零第三方品牌词、零真实网络/端口；本文件及其断言
// 是这个 PR 的全部范围，不触碰 `metre-app.ts`/`main.ts`/任何已有生产文件。

import { describe, expect, it } from "vitest";
import {
  GatewayClient,
  type GatewaySocket,
  type GatewaySocketFactory,
  type Scheduler,
} from "../transport/gateway-client.ts";
import { ThreadRpcClient, ThreadRpcRequestError } from "../transport/thread-rpc-client.ts";
import { ThreadReconnectCatchup } from "../transport/reconnect-catchup.ts";
import type { ThreadEventEnvelope } from "../transport/rpc-types.ts";
import { LiveShellFacade, type LiveShellRpcPort } from "../controllers/live-shell-facade.ts";
import type { BoardControllerSchedulerPort, BoardControllerState } from "../controllers/board-controller.ts";
import { MetreThreadBridge } from "../components/metre-app.ts";

const THREAD_ID = "agent:main:main";

// ---------------------------------------------------------------------------
// 手动可控的超时调度器（网关重连/请求超时）—— 与 live-gateway-smoke.test.ts
// 完全相同的依赖注入测试缝。
// ---------------------------------------------------------------------------

interface ManualScheduler {
  readonly scheduler: Scheduler;
  fireLatest(): void;
}

function createManualScheduler(): ManualScheduler {
  let nextHandle = 1;
  const pending = new Map<number, () => void>();
  const scheduler: Scheduler = {
    setTimeout(fn: () => void, _delay: number) {
      const handle = nextHandle++;
      pending.set(handle, fn);
      return handle;
    },
    clearTimeout(handle: unknown) {
      pending.delete(handle as number);
    },
  };
  return {
    scheduler,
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
// BoardController 定时刷新用的手动 interval 调度器：本套件内从不自动触发
// （每次刷新都由事件/重连显式驱动），只记录注册/清理次数以验证 dispose()。
// ---------------------------------------------------------------------------

interface ManualIntervalScheduler {
  readonly scheduler: BoardControllerSchedulerPort;
  activeCount(): number;
  totalRegistered(): number;
}

function createManualIntervalScheduler(): ManualIntervalScheduler {
  let nextHandle = 1;
  let totalRegistered = 0;
  const active = new Set<number>();
  const scheduler: BoardControllerSchedulerPort = {
    setInterval(_fn: () => void, _delayMs: number) {
      totalRegistered += 1;
      const handle = nextHandle++;
      active.add(handle);
      return handle;
    },
    clearInterval(handle: unknown) {
      active.delete(handle as number);
    },
  };
  return {
    scheduler,
    activeCount: () => active.size,
    totalRegistered: () => totalRegistered,
  };
}

// ---------------------------------------------------------------------------
// 内存版 WebSocket —— 与 live-gateway-smoke.test.ts 完全相同的形状。
// ---------------------------------------------------------------------------

interface FakeSocketHandle {
  readonly socket: GatewaySocket;
  fire(type: string, event?: { readonly data?: unknown }): void;
}

function createFakeSocket(onSend: (frame: Record<string, unknown>) => void): FakeSocketHandle {
  const listenersByType = new Map<string, Array<(event?: { readonly data?: unknown }) => void>>();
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

  return { socket, fire };
}

type RequestHandler = (params: Readonly<Record<string, unknown>> | undefined) => unknown;

/**
 * 把一个真实 `GatewayClient` 接到内存假 socket 上——与 live-gateway-smoke.test.ts
 * 相同的测试缝——并额外记录每一次 `connect` 请求的 params，便于场景断言握手
 * 形状（含 `client.platform`、不含顶层 `nonce`），而不必重复 `GatewayClient`
 * 自身的内部实现。
 */
class LiveShellE2EHarness {
  readonly gateway: GatewayClient;
  readonly sentConnectParams: Array<Readonly<Record<string, unknown>>> = [];

  private readonly manualScheduler: ManualScheduler;
  private readonly requestHandlers = new Map<string, RequestHandler>();
  private activeSocket: FakeSocketHandle | null = null;
  private connectCount = 0;

  constructor() {
    this.manualScheduler = createManualScheduler();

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
      platform: "windows",
      reconnectBaseDelayMs: 50,
      reconnectMaxDelayMs: 200,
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
      this.sentConnectParams.push(frame.params as Readonly<Record<string, unknown>>);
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

  get currentSocket(): FakeSocketHandle {
    if (!this.activeSocket) {
      throw new Error("live-shell-e2e harness: no socket connection attempt yet");
    }
    return this.activeSocket;
  }

  handshakeCurrentSocket(): void {
    const socket = this.currentSocket;
    socket.fire("open");
    this.gateway.handleFrame({
      type: "event",
      event: "connect.challenge",
      payload: { nonce: `nonce-${this.connectCount}` },
    });
  }

  connectAndHandshake(): void {
    this.gateway.start();
    this.handshakeCurrentSocket();
  }

  disconnectAbruptly(): void {
    this.currentSocket.fire("close");
  }

  fireReconnectTimer(): void {
    this.manualScheduler.fireLatest();
  }
}

// BoardController 的 refresh() 链路比 ProviderAvailabilityController 多两跳微任务——
// MetreBoardClient.getSnapshot() 内部 `return this.dedupe(...)` 未 await 产生一次
// Promise 收编跳转,dedupe() 用 `.finally(...)` 包装在途请求再产生一次跳转——默认
// 6 轮对总谱链路偏紧,放宽到 20 轮留出安全余量。
async function flushAsync(turns = 20): Promise<void> {
  for (let i = 0; i < turns; i += 1) {
    await Promise.resolve();
  }
}

// ---------------------------------------------------------------------------
// 固定数据构造器
// ---------------------------------------------------------------------------

interface VoiceFixtureOptions {
  readonly threadId: string;
  readonly mark: "done" | "run" | "fail" | "wait";
  readonly external?: boolean;
  readonly provider?: string | null;
}

function voiceFixture(options: VoiceFixtureOptions): Record<string, unknown> {
  return {
    threadId: options.threadId,
    parentThreadId: null,
    title: options.threadId,
    model: null,
    external: options.external ?? false,
    provider: options.provider ?? null,
    mark: options.mark,
    status: null,
    doing: options.mark === "run",
    startedAt: null,
    endedAt: null,
    requestAt: null,
    usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0, points: 0 },
  };
}

function boardSnapshotFixture(overrides: {
  readonly generatedAt: number;
  readonly lastSequence: number;
  readonly voices: readonly Record<string, unknown>[];
  readonly pending?: readonly Record<string, unknown>[];
}): Record<string, unknown> {
  return {
    generatedAt: overrides.generatedAt,
    voices: overrides.voices,
    plan: [],
    pending: overrides.pending ?? [],
    changes: [],
    measures: [],
    errors: [],
    usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0, points: 0 },
    rawCount: overrides.voices.length,
    lastSequence: overrides.lastSequence,
  };
}

function providerCatalogFixture(): Record<string, unknown> {
  return {
    items: [
      { provider: "claude", status: "ready", displayName: "Claude Code" },
      { provider: "codex", status: "not_logged_in", displayName: "Codex" },
      { provider: "antigravity", status: "not_installed", displayName: "Antigravity" },
    ],
  };
}

// ---------------------------------------------------------------------------
// 共享环境：一个真实 GatewayClient + LiveShellFacade + MetreThreadBridge +
// ThreadRpcClient，与 metre-app.ts 生产接线完全一致（只少了它自己的
// DOM/Lit 层，那部分不在本文件范围内）。
// ---------------------------------------------------------------------------

interface Environment {
  readonly harness: LiveShellE2EHarness;
  readonly facade: LiveShellFacade;
  readonly threadBridge: MetreThreadBridge;
  readonly threadRpc: ThreadRpcClient;
  readonly boardScheduler: ManualIntervalScheduler;
  readonly boardStates: BoardControllerState[];
}

function createEnvironment(): Environment {
  const harness = new LiveShellE2EHarness();
  const boardScheduler = createManualIntervalScheduler();
  const rpcPort: LiveShellRpcPort = {
    request: (method, params) => harness.gateway.request(method, params ?? {}),
  };
  const facade = new LiveShellFacade({
    rpc: rpcPort,
    connection: harness.gateway,
    boardScheduler: boardScheduler.scheduler,
    boardRefreshIntervalMs: 15_000,
    providerDebounceMs: 0,
  });
  const threadBridge = new MetreThreadBridge({ rpc: rpcPort });
  const threadRpc = new ThreadRpcClient({
    rpc: rpcPort,
    getConnectionState: () => harness.gateway.getState(),
  });

  const boardStates: BoardControllerState[] = [];
  facade.onBoardStateChange((state) => boardStates.push(state));

  // 与 metre-app.ts 把实时推送帧同时喂给“逐线程重组层”和“总谱事件驱动刷新”
  // 的接线方式一致。
  harness.gateway.onThreadEvent((envelope: ThreadEventEnvelope) => {
    void threadBridge.ingest(envelope);
    facade.notifyThreadEvent();
  });

  return { harness, facade, threadBridge, threadRpc, boardScheduler, boardStates };
}

// ---------------------------------------------------------------------------
// 场景1：首连握手 + 双控制器初始化
// ---------------------------------------------------------------------------

describe("场景1：首连握手后 LiveShellFacade 同步拉通外部引擎目录与总谱快照", () => {
  it("connect 帧含 client.platform 且无顶层 nonce；connected 后两侧数据源均正确初始化", async () => {
    const env = createEnvironment();
    const { harness, facade } = env;

    harness.onRequest("agents.bridge.catalog", () => providerCatalogFixture());
    harness.onRequest("metre.board.snapshot", () =>
      boardSnapshotFixture({
        generatedAt: 1000,
        lastSequence: 2,
        voices: [
          voiceFixture({ threadId: "v-done", mark: "done" }),
          voiceFixture({ threadId: "v-wait", mark: "wait" }),
          voiceFixture({ threadId: "v-fail", mark: "fail", external: true, provider: "claude" }),
          voiceFixture({ threadId: "v-run", mark: "run" }),
        ],
        pending: [
          { id: "p-1", threadId: "v-wait", source: "user_question", summary: "等待用户", createdAt: 500 },
        ],
      }),
    );

    harness.connectAndHandshake();
    expect(harness.gateway.getState()).toBe("connected");
    expect(harness.sentConnectParams).toHaveLength(1);
    const connectParams = harness.sentConnectParams[0] as { client?: { platform?: unknown } };
    expect(connectParams.client?.platform).toBe("windows");
    expect(connectParams).not.toHaveProperty("nonce");

    facade.hostConnected();
    await flushAsync();

    const providerState = facade.getProviderState();
    expect(providerState.loadState).toBe("ready");
    const menuEntries = facade.getProviderMenuEntries();
    expect(menuEntries.map((entry) => entry.provider)).toEqual(["claude", "codex", "antigravity"]);
    expect(menuEntries.map((entry) => entry.badge)).toEqual(["available", "needs-login", "not-installed"]);
    expect(menuEntries.find((entry) => entry.provider === "claude")?.canLaunchNow).toBe(true);

    const boardState = facade.getBoardState();
    expect(boardState.status).toBe("ready");
    expect(boardState.snapshot?.lastSequence).toBe(2);
    expect(facade.getTotalPendingCount()).toBe(1);
    // 紧急度排序：等待审批 > 运行中 > 出错 > 已完成。
    expect(facade.getFilteredVoices().map((voice) => voice.threadId)).toEqual([
      "v-wait",
      "v-run",
      "v-fail",
      "v-done",
    ]);

    expect(env.boardScheduler.totalRegistered()).toBe(1);
    expect(env.boardScheduler.activeCount()).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// 场景2：实时线程流 thread.event 驱动 MetreThreadBridge 投影与总谱联动刷新
// ---------------------------------------------------------------------------

describe("场景2：实时线程流 thread.event 驱动主时间线投影与总谱联动刷新", () => {
  it("live thread.event 推送后主时间线正确投影，并触发总谱重新拉取", async () => {
    const env = createEnvironment();
    const { harness, facade, threadBridge } = env;

    let snapshotCalls = 0;
    harness.onRequest("agents.bridge.catalog", () => providerCatalogFixture());
    harness.onRequest("metre.board.snapshot", () => {
      snapshotCalls += 1;
      return boardSnapshotFixture({
        generatedAt: snapshotCalls,
        lastSequence: snapshotCalls,
        voices: [voiceFixture({ threadId: THREAD_ID, mark: snapshotCalls > 1 ? "done" : "run" })],
      });
    });
    harness.onRequest("thread.events.replay", () => ({
      threadId: THREAD_ID,
      mode: "snapshot",
      events: [],
      lastSequence: 0,
      synchronized: true,
    }));

    harness.connectAndHandshake();
    facade.hostConnected();
    await flushAsync();
    expect(snapshotCalls).toBe(1);
    expect(facade.getBoardState().snapshot?.lastSequence).toBe(1);

    harness.gateway.handleFrame({
      type: "event",
      event: "thread.event",
      payload: { sequence: 1, threadId: THREAD_ID, kind: "message.created", payload: { text: "你好" } },
    });
    await flushAsync();

    expect(threadBridge.projectedItems(THREAD_ID).map((item) => item.sequence)).toEqual([1]);
    expect(snapshotCalls).toBe(2);
    expect(facade.getBoardState().snapshot?.lastSequence).toBe(2);
    expect(facade.getFilteredVoices()[0]?.mark).toBe("done");
  });
});

// ---------------------------------------------------------------------------
// 场景3：断连保旧 + 写操作守卫 + 重连无损补齐
// ---------------------------------------------------------------------------

describe("场景3：断连保旧 + 写操作守卫 + 重连后 thread.events.replay delta 无缝补齐", () => {
  it("断线后总谱降级为 stale 且保留旧数据；写操作立即拒绝；重连后总谱恢复 ready 且线程补齐缺口", async () => {
    const env = createEnvironment();
    const { harness, facade, threadBridge, threadRpc } = env;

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

    let boardCalls = 0;
    harness.onRequest("agents.bridge.catalog", () => providerCatalogFixture());
    harness.onRequest("metre.board.snapshot", () => {
      boardCalls += 1;
      return boardSnapshotFixture({
        generatedAt: boardCalls,
        lastSequence: boardCalls,
        voices: [voiceFixture({ threadId: THREAD_ID, mark: "run" })],
      });
    });

    harness.connectAndHandshake();
    facade.hostConnected();
    await flushAsync();
    expect(boardCalls).toBe(1);

    harness.gateway.handleFrame({ type: "event", event: "thread.event", payload: catalog[0] });
    harness.gateway.handleFrame({ type: "event", event: "thread.event", payload: catalog[1] });
    await flushAsync();
    expect(threadBridge.projectedItems(THREAD_ID).map((item) => item.sequence)).toEqual([1, 2]);
    // 初始 1 次 + 两次实时事件各触发一次 refresh() 调用,但两次 refresh() 的
    // fetchSnapshot(scope) 参数相同且第一次尚在途,MetreBoardClient.dedupe() 把
    // 第二次折叠进同一个 in-flight Promise,底层 RPC 实际只多打 1 次。
    expect(boardCalls).toBe(2);

    harness.disconnectAbruptly();
    expect(harness.gateway.getState()).toBe("reconnecting");
    await flushAsync();

    const staleState = facade.getBoardState();
    expect(staleState.status).toBe("stale");
    expect(staleState.messageZh).toBe("连接已断开，显示断线前的数据");
    expect(staleState.snapshot?.lastSequence).toBe(2); // 保留断线前最后一份好快照，不清空
    expect(boardCalls).toBe(2); // 离线短路：绝不会真的打到传输层

    await expect(threadRpc.metreLock()).rejects.toThrow("网关未连接，暂不可执行该操作");
    await expect(threadRpc.metreLock()).rejects.toBeInstanceOf(ThreadRpcRequestError);
    await expect(threadRpc.metreUnlock("dev-secret")).rejects.toThrow("网关未连接，暂不可执行该操作");

    harness.fireReconnectTimer();
    harness.handshakeCurrentSocket();
    expect(harness.gateway.getState()).toBe("connected");
    await flushAsync();

    const recoveredState = facade.getBoardState();
    expect(recoveredState.status).toBe("ready");
    expect(recoveredState.snapshot?.lastSequence).toBe(3); // 断线前 2 次 + 重连 refreshNow() 再 1 次

    const healed = await threadBridge.handleConnectionRestored(THREAD_ID);
    expect(healed.map((item) => item.sequence)).toEqual([1, 2, 3, 4]);
  });
});

// ---------------------------------------------------------------------------
// 场景4：Metre 锁定防泄漏 + 抗连接抖动 + 密码解锁协议字段校验
// ---------------------------------------------------------------------------

describe("场景4：Metre 锁定防泄漏 + 抗连接抖动 + metreUnlock 协议字段校验", () => {
  it("锁定后立即清空敏感总谱并转入 locked；断连/重连抖动绝不降级回 stale；metreUnlock 解锁后恢复 ready", async () => {
    const env = createEnvironment();
    const { harness, facade, threadRpc } = env;

    let locked = true;
    harness.onRequest("agents.bridge.catalog", () => providerCatalogFixture());
    harness.onRequest("metre.board.snapshot", () => {
      if (locked) {
        throw new Error("正式版中 Metre 需要先输入开发者密码解锁");
      }
      return boardSnapshotFixture({
        generatedAt: 9,
        lastSequence: 9,
        voices: [voiceFixture({ threadId: THREAD_ID, mark: "wait" })],
      });
    });
    let unlockParams: Readonly<Record<string, unknown>> | undefined;
    harness.onRequest("pinkie.guard.metreUnlock", (params) => {
      unlockParams = params;
      locked = false;
      return { locked: false, raw: {} };
    });

    harness.connectAndHandshake();
    facade.hostConnected();
    await flushAsync();

    const lockedState = facade.getBoardState();
    expect(lockedState.status).toBe("locked");
    expect(lockedState.messageZh).toBe("正式版中 Metre 需要先输入开发者密码解锁");
    expect(lockedState.snapshot).toBeNull();

    // 断连/重连抖动：安全态优先，绝不把 locked 降级回 stale。
    harness.disconnectAbruptly();
    await flushAsync();
    expect(facade.getBoardState().status).toBe("locked");

    harness.fireReconnectTimer();
    harness.handshakeCurrentSocket();
    await flushAsync();
    // 重连后仍处于锁定（后端尚未解锁），绝未被连接抖动冲掉。
    expect(facade.getBoardState().status).toBe("locked");
    expect(facade.getBoardState().snapshot).toBeNull();

    await threadRpc.metreUnlock("dev-secret-code");
    expect(unlockParams).toBeDefined();
    expect(unlockParams?.password).toBe("dev-secret-code");
    expect(unlockParams).not.toHaveProperty("code");

    await facade.refreshBoard();
    const unlockedState = facade.getBoardState();
    expect(unlockedState.status).toBe("ready");
    expect(unlockedState.snapshot?.lastSequence).toBe(9);
  });
});

// ---------------------------------------------------------------------------
// 场景5：facade.dispose() 销毁清理
// ---------------------------------------------------------------------------

describe("场景5：facade.dispose() 销毁清理", () => {
  it("dispose 后清空所有定时器与连接监听，后续事件/调用均为空操作", async () => {
    const env = createEnvironment();
    const { harness, facade, boardScheduler, boardStates } = env;

    harness.onRequest("agents.bridge.catalog", () => providerCatalogFixture());
    harness.onRequest("metre.board.snapshot", () =>
      boardSnapshotFixture({
        generatedAt: 1,
        lastSequence: 1,
        voices: [voiceFixture({ threadId: THREAD_ID, mark: "run" })],
      }),
    );

    harness.connectAndHandshake();
    facade.hostConnected();
    await flushAsync();
    expect(boardScheduler.activeCount()).toBe(1);

    const stateCountBeforeDispose = boardStates.length;
    facade.dispose();
    expect(boardScheduler.activeCount()).toBe(0);

    // 后续实时事件、连接状态变化、显式刷新均应为空操作，不再触发任何监听回调或请求。
    harness.gateway.handleFrame({
      type: "event",
      event: "thread.event",
      payload: { sequence: 2, threadId: THREAD_ID, kind: "message.updated" },
    });
    await flushAsync();
    expect(boardStates.length).toBe(stateCountBeforeDispose);

    await expect(facade.refreshBoard()).resolves.toBeUndefined();
    await expect(facade.refreshProviders()).resolves.toBeUndefined();
    expect(boardStates.length).toBe(stateCountBeforeDispose);

    harness.disconnectAbruptly();
    harness.fireReconnectTimer();
    harness.handshakeCurrentSocket();
    await flushAsync();
    expect(boardStates.length).toBe(stateCountBeforeDispose);
  });
});

// ---------------------------------------------------------------------------
// 场景6（W1）：旧会话历史载入 + 用户消息乐观回显 + 30s 重连去重（有/无 K1 双路径）
// ---------------------------------------------------------------------------

describe("场景6（W1）：旧会话 chat.history 载入、乐观回显与断线重连去重", () => {
  it("打开旧会话先载历史再 replay；发送立刻回显；K1 user_message 到达后替换且 30s 重连不重复", async () => {
    const env = createEnvironment();
    const { harness, threadBridge } = env;
    const callOrder: string[] = [];

    const persistedMessages: Array<Record<string, unknown>> = [
      { id: "old-u1", role: "user", content: "昨天的提问", timestamp: 1_700_000_001_000 },
      { id: "old-a1", role: "assistant", content: "昨天的回复", timestamp: 1_700_000_002_000 },
    ];
    const replayLog: ThreadEventEnvelope[] = [];

    harness.onRequest("chat.history", () => {
      callOrder.push("chat.history");
      return { sessionKey: THREAD_ID, messages: [...persistedMessages] };
    });
    harness.onRequest("thread.events.replay", (params) => {
      callOrder.push("thread.events.replay");
      const after = (params?.afterSequence as number | undefined) ?? 0;
      const events = replayLog.filter((ev) => ev.sequence > after);
      return {
        threadId: THREAD_ID,
        mode: after > 0 ? "delta" : "snapshot",
        events,
        lastSequence: replayLog.at(-1)?.sequence ?? 0,
        synchronized: true,
      };
    });

    harness.connectAndHandshake();

    // 1. 打开旧会话（内核重启后内存 replay 为空，历史来自 chat.history）。
    const initial = await threadBridge.sync(THREAD_ID);
    expect(callOrder.slice(0, 2)).toEqual(["chat.history", "thread.events.replay"]);
    expect(initial.map((item) => (item.type === "event" ? (item.envelope.payload as { text?: string }).text : ""))).toEqual([
      "昨天的提问",
      "昨天的回复",
    ]);

    // 2. 用户发送新消息 -> 立刻乐观回显。
    const afterOptimistic = threadBridge.recordOptimisticUserMessage(THREAD_ID, "今天的新问题", "idem-w1-k1");
    expect(afterOptimistic).toHaveLength(3);
    expect((afterOptimistic[2] as { type: "event"; envelope: { payload: { text: string; optimistic?: boolean } } }).envelope.payload).toMatchObject({
      text: "今天的新问题",
      optimistic: true,
    });

    // 3. K1 内核回传 user_message + assistant_message，乐观条目被真实事件替换，不重复。
    const userEv: ThreadEventEnvelope = {
      sequence: 1,
      threadId: THREAD_ID,
      kind: "user_message",
      commandId: "idem-w1-k1",
      at: 1_700_000_010_000,
      payload: { role: "user", text: "今天的新问题", messageId: "srv-u2" },
    };
    const replyEv: ThreadEventEnvelope = {
      sequence: 2,
      threadId: THREAD_ID,
      kind: "assistant_message",
      at: 1_700_000_011_000,
      payload: { role: "assistant", text: "今天的回复", messageId: "srv-a2" },
    };
    replayLog.push(userEv, replyEv);
    persistedMessages.push(
      { id: "srv-u2", role: "user", content: "今天的新问题", timestamp: 1_700_000_010_000 },
      { id: "srv-a2", role: "assistant", content: "今天的回复", timestamp: 1_700_000_011_000 },
    );

    harness.gateway.handleFrame({ type: "event", event: "thread.event", payload: userEv });
    await flushAsync();
    const afterK1 = threadBridge.projectedItems(THREAD_ID);
    expect(afterK1).toHaveLength(3);
    expect(afterK1[2]?.sequence).toBe(1);

    // 4. 模拟 30s 断线期间产生 replyEv，重连后 refresh history + replay 零重复。
    harness.disconnectAbruptly();
    harness.fireReconnectTimer();
    harness.handshakeCurrentSocket();
    const afterReconnect = await threadBridge.handleConnectionRestored(THREAD_ID);
    expect(
      afterReconnect.map((item) =>
        item.type === "event" ? `${item.kind}:${(item.envelope.payload as { text?: string }).text}` : item.type,
      ),
    ).toEqual([
      "user_message:昨天的提问",
      "assistant_message:昨天的回复",
      "user_message:今天的新问题",
      "assistant_message:今天的回复",
    ]);
  });

  it("无 K1 user_message 时：乐观消息保持在助手回复之前，断线重连拉历史后自动去重不重复", async () => {
    const env = createEnvironment();
    const { harness, threadBridge } = env;

    const persistedMessages: Array<Record<string, unknown>> = [];
    const replayLog: ThreadEventEnvelope[] = [];

    harness.onRequest("chat.history", () => ({
      sessionKey: THREAD_ID,
      messages: [...persistedMessages],
    }));
    harness.onRequest("thread.events.replay", (params) => {
      const after = (params?.afterSequence as number | undefined) ?? 0;
      return {
        threadId: THREAD_ID,
        mode: after > 0 ? "delta" : "snapshot",
        events: replayLog.filter((ev) => ev.sequence > after),
        lastSequence: replayLog.at(-1)?.sequence ?? 0,
        synchronized: true,
      };
    });

    harness.connectAndHandshake();
    await threadBridge.sync(THREAD_ID);

    // 用户发送 -> 立刻乐观回显。
    threadBridge.recordOptimisticUserMessage(THREAD_ID, "无 K1 路径测试", "idem-no-k1");
    // 旧内核不发 user_message，只发 assistant_message。
    const replyEv: ThreadEventEnvelope = {
      sequence: 1,
      threadId: THREAD_ID,
      kind: "assistant_message",
      at: Date.now() + 100,
      payload: { role: "assistant", text: "收到，已处理" },
    };
    replayLog.push(replyEv);
    harness.gateway.handleFrame({ type: "event", event: "thread.event", payload: replyEv });
    await flushAsync();

    // 乐观用户消息仍稳稳排在助手回复之前。
    const midItems = threadBridge.projectedItems(THREAD_ID);
    expect(
      midItems.map((item) =>
        item.type === "event" ? `${item.kind}:${(item.envelope.payload as { text?: string }).text}` : item.type,
      ),
    ).toEqual(["user_message:无 K1 路径测试", "assistant_message:收到，已处理"]);

    // 断线重连后 chat.history 返回已落盘的一问一答，去重后严格为两条、零重复。
    persistedMessages.push(
      { id: "disk-u1", role: "user", content: "无 K1 路径测试", timestamp: Date.now() },
      { id: "disk-a1", role: "assistant", content: "收到，已处理", timestamp: Date.now() + 100 },
    );
    harness.disconnectAbruptly();
    harness.fireReconnectTimer();
    harness.handshakeCurrentSocket();
    const afterReconnect = await threadBridge.handleConnectionRestored(THREAD_ID);
    expect(
      afterReconnect.map((item) =>
        item.type === "event" ? `${item.kind}:${(item.envelope.payload as { text?: string }).text}` : item.type,
      ),
    ).toEqual(["user_message:无 K1 路径测试", "assistant_message:收到，已处理"]);
  });
});

// ---------------------------------------------------------------------------
// 场景7（W2）：助手增量合并成一条 + 重连后与 chat.history 去重 + 未知 kind 推进序号
// ---------------------------------------------------------------------------

describe("场景7（W2）：流式助手增量合并与丰富事件类型投影", () => {
  it("同 run 的多条 assistant_message 增量合并为一条，重连后与落盘历史去重且未知 kind 正常推进序号", async () => {
    const env = createEnvironment();
    const { harness, threadBridge } = env;

    const replayLog: ThreadEventEnvelope[] = [];
    const persisted: Array<Record<string, unknown>> = [];

    harness.onRequest("chat.history", () => ({
      sessionKey: THREAD_ID,
      messages: [...persisted],
    }));
    harness.onRequest("thread.events.replay", (params) => {
      const after = (params?.afterSequence as number | undefined) ?? 0;
      return {
        threadId: THREAD_ID,
        mode: after > 0 ? "delta" : "snapshot",
        events: replayLog.filter((ev) => ev.sequence > after),
        lastSequence: replayLog.at(-1)?.sequence ?? 0,
        synchronized: true,
      };
    });

    harness.connectAndHandshake();
    await threadBridge.sync(THREAD_ID);

    const streamEvents: ThreadEventEnvelope[] = [
      {
        sequence: 1,
        threadId: THREAD_ID,
        kind: "assistant_message",
        commandId: "run-w2",
        at: 1000,
        payload: { runId: "run-w2", stream: "assistant", data: { text: "正在", delta: "正在" } },
      },
      {
        sequence: 2,
        threadId: THREAD_ID,
        kind: "assistant_message",
        commandId: "run-w2",
        at: 1050,
        payload: { runId: "run-w2", stream: "assistant", data: { text: "正在检查", delta: "检查" } },
      },
      {
        sequence: 3,
        threadId: THREAD_ID,
        kind: "assistant_message",
        commandId: "run-w2",
        at: 1100,
        payload: { runId: "run-w2", stream: "assistant", data: { text: "正在检查完成。", delta: "完成。" } },
      },
      {
        sequence: 4,
        threadId: THREAD_ID,
        kind: "agent_patch",
        at: 1200,
        payload: { data: { modified: ["src/app.ts"], summary: "修改 1 个文件" } },
      },
      {
        sequence: 5,
        threadId: THREAD_ID,
        kind: "future.experimental.kind",
        at: 1300,
        payload: { ignored: true },
      },
    ];
    replayLog.push(...streamEvents);
    for (const ev of streamEvents) {
      harness.gateway.handleFrame({ type: "event", event: "thread.event", payload: ev });
    }
    await flushAsync();

    // 3 条同 run 助手增量合并成 1 条，总计 3 条（合并后的助手消息 + patch + 未知 kind）。
    const items = threadBridge.projectedItems(THREAD_ID);
    expect(items).toHaveLength(3);
    expect(items[0]?.type).toBe("event");
    expect((items[0] as { type: "event"; envelope: { payload: { text?: string } } }).envelope.payload.text).toBe(
      "正在检查完成。",
    );
    expect((items[1] as { type: "event"; kind: string }).kind).toBe("agent_patch");
    expect((items[2] as { type: "event"; kind: string; sequence: number }).kind).toBe("future.experimental.kind");
    expect(items[2]?.sequence).toBe(5);

    // 重连后 chat.history 返回同一条已落盘的完整助手消息 -> 与合并后的 live 助手消息去重为零重复。
    persisted.push({
      id: "hist-a1",
      role: "assistant",
      runId: "run-w2",
      content: "正在检查完成。",
      timestamp: 1100,
    });
    harness.disconnectAbruptly();
    harness.fireReconnectTimer();
    harness.handshakeCurrentSocket();
    const afterReconnect = await threadBridge.handleConnectionRestored(THREAD_ID);
    expect(afterReconnect).toHaveLength(3);
    expect(
      afterReconnect.filter((i) => i.type === "event" && i.kind === "assistant_message"),
    ).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// 场景8（W3）：重连后多会话并发补齐（replay + thread.pending.list + thread.background.list）
// ---------------------------------------------------------------------------

describe("场景8（W3）：重连后多会话并发补齐，开着会话 A 时会话 B 的审批与后台任务在回到 B 前已就位", () => {
  it("断线重连后并发补齐选中会话 A、副栏声部与侧栏会话 B，切换回 B 前审批与后台任务已全部就位", async () => {
    const env = createEnvironment();
    const { harness, threadBridge } = env;

    const sessionA = "agent:metre:session-A";
    const sessionB = "agent:metre:session-B";
    const replayByThread: Record<string, ThreadEventEnvelope[]> = {
      [sessionA]: [{ sequence: 1, threadId: sessionA, kind: "assistant_message", payload: { text: "A 初始" } }],
      [sessionB]: [{ sequence: 1, threadId: sessionB, kind: "assistant_message", payload: { text: "B 初始" } }],
    };
    const pendingByThread: Record<string, Array<Record<string, unknown>>> = {
      [sessionA]: [],
      [sessionB]: [],
    };
    const backgroundByThread: Record<string, Array<Record<string, unknown>>> = {
      [sessionA]: [],
      [sessionB]: [],
    };
    const requestedMethods: Array<{ method: string; threadId: string }> = [];

    harness.onRequest("chat.history", (params) => ({
      sessionKey: String(params?.sessionKey ?? ""),
      messages: [],
    }));
    harness.onRequest("thread.events.replay", (params) => {
      const threadId = String(params?.threadId ?? "");
      const after = (params?.afterSequence as number | undefined) ?? 0;
      requestedMethods.push({ method: "thread.events.replay", threadId });
      const list = replayByThread[threadId] ?? [];
      return {
        threadId,
        mode: after > 0 ? "delta" : "snapshot",
        events: list.filter((ev) => ev.sequence > after),
        lastSequence: list.at(-1)?.sequence ?? 0,
        synchronized: true,
      };
    });
    harness.onRequest("thread.pending.list", (params) => {
      const threadId = String(params?.threadId ?? "");
      requestedMethods.push({ method: "thread.pending.list", threadId });
      return {
        threadId,
        pending: pendingByThread[threadId] ?? [],
        descendants: [],
      };
    });
    harness.onRequest("thread.background.list", (params) => {
      const threadId = String(params?.threadId ?? "");
      requestedMethods.push({ method: "thread.background.list", threadId });
      return {
        threadId,
        jobs: backgroundByThread[threadId] ?? [],
      };
    });

    const catchup = new ThreadReconnectCatchup({
      rpc: { request: (method, params) => harness.gateway.request(method, params ?? {}) },
      replayThread: (threadId) => threadBridge.handleConnectionRestored(threadId),
    });

    harness.connectAndHandshake();
    await threadBridge.sync(sessionA);

    // 断线期间：用户停留在会话 A，后台的会话 B 产生新事件、一条待审批请求和一条后台任务。
    harness.disconnectAbruptly();
    replayByThread[sessionB]!.push({
      sequence: 2,
      threadId: sessionB,
      kind: "assistant_message",
      payload: { role: "assistant", text: "B 断线期间的进展" },
    });
    pendingByThread[sessionB]!.push({
      id: "apr-b-reconnect",
      threadId: sessionB,
      source: "exec_approval",
      state: "pending",
      createdAt: 5000,
      payload: { command: "git push" },
    });
    backgroundByThread[sessionB]!.push({
      jobId: "bg-b-build",
      detail: "后台打包",
      startedAt: 4000,
    });

    // 重连恢复：仍然停留在会话 A，并发补齐选中 A + 侧栏 B。
    harness.fireReconnectTimer();
    harness.handshakeCurrentSocket();
    requestedMethods.length = 0;

    const summary = await catchup.catchUp({
      selectedKey: sessionA,
      sidebarSessions: [
        { key: sessionA, label: "会话 A", updatedAt: 100 },
        { key: sessionB, label: "会话 B", hasActiveRun: true, updatedAt: 200 },
      ],
    });

    expect(summary.targetThreadIds).toEqual([sessionA, sessionB]);
    expect(requestedMethods).toEqual(
      expect.arrayContaining([
        { method: "thread.events.replay", threadId: sessionA },
        { method: "thread.pending.list", threadId: sessionA },
        { method: "thread.background.list", threadId: sessionA },
        { method: "thread.events.replay", threadId: sessionB },
        { method: "thread.pending.list", threadId: sessionB },
        { method: "thread.background.list", threadId: sessionB },
      ]),
    );

    // 关键验收：在用户切回会话 B 之前，B 的审批队列、后台任务和补发事件均已就位。
    expect(catchup.getCachedApprovalQueue(sessionB)?.primary?.id).toBe("apr-b-reconnect");
    expect(catchup.getBackgroundJobs(sessionB)).toEqual([
      { jobId: "bg-b-build", detail: "后台打包", startedAt: 4000 },
    ]);
    expect(threadBridge.projectedItems(sessionB).map((item) => item.sequence)).toEqual([1, 2]);
  });
});

// ---------------------------------------------------------------------------
// 场景9（L4）：排队消息提升为插话（queued-message.promote-to-steer，后端见 #460）
// ---------------------------------------------------------------------------

describe("场景9（L4）：排队消息经环回网关提升为插话", () => {
  it("请求只带 sessionKey + messageId；提升成功后返回 promoted/remaining，队列不再保留该消息", async () => {
    const env = createEnvironment();
    const { harness } = env;
    const sessionKey = "agent:metre:session-L4";
    const queue = [
      { messageId: "msg-1", prompt: "先看日志" },
      { messageId: "msg-2", prompt: "再跑测试" },
    ];
    const received: Array<Readonly<Record<string, unknown>>> = [];

    harness.onRequest("queued-message.promote-to-steer", (params) => {
      received.push(params ?? {});
      const index = queue.findIndex((item) => item.messageId === params?.messageId);
      if (index === -1) {
        return { ok: false, promoted: false, unavailableReason: "not_queued" };
      }
      queue.splice(index, 1);
      return { ok: true, promoted: true, sessionId: "run-1", remaining: queue.length };
    });

    harness.connectAndHandshake();
    await flushAsync();

    const promoted = await harness.gateway.request("queued-message.promote-to-steer", {
      sessionKey,
      messageId: "msg-2",
    });
    expect(promoted).toEqual({ ok: true, promoted: true, sessionId: "run-1", remaining: 1 });
    expect(received).toEqual([{ sessionKey, messageId: "msg-2" }]);
    expect(queue.map((item) => item.messageId)).toEqual(["msg-1"]);

    const missing = await harness.gateway.request("queued-message.promote-to-steer", {
      sessionKey,
      messageId: "msg-2",
    });
    expect(missing).toEqual({ ok: false, promoted: false, unavailableReason: "not_queued" });
  });

  it("无活跃 run 时返回 no_active_run 且消息保留在队列；服务端校验失败以 request error 抛出", async () => {
    const env = createEnvironment();
    const { harness } = env;
    const sessionKey = "agent:metre:session-L4-idle";
    const queue = [{ messageId: "msg-9", prompt: "排队中" }];

    harness.onRequest("queued-message.promote-to-steer", (params) => {
      if (!params?.messageId && !params?.text) {
        throw new Error("invalid queued-message.promote-to-steer params: messageId or text is required");
      }
      return { ok: false, promoted: false, unavailableReason: "no_active_run" };
    });

    harness.connectAndHandshake();
    await flushAsync();

    const idle = await harness.gateway.request("queued-message.promote-to-steer", {
      sessionKey,
      messageId: "msg-9",
    });
    expect(idle).toEqual({ ok: false, promoted: false, unavailableReason: "no_active_run" });
    expect(queue).toHaveLength(1);

    await expect(
      harness.gateway.request("queued-message.promote-to-steer", { sessionKey }),
    ).rejects.toThrow(/messageId or text is required/);
  });
});
