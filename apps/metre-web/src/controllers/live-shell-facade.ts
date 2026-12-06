// K8-3/K8-4：实时模式数据门面 `LiveShellFacade`，串联三个已合入 `gh/main` 的只读数据源：
// `transport/provider-availability-client.ts`（#330，`agents.bridge.*` 可用性/目录 RPC
// 客户端）、`transport/metre-board-client.ts`（#332，`metre.board.*` 总谱快照 RPC 客户端）、
// `controllers/provider-availability-controller.ts`（#333，外部引擎可用性状态控制器，吃一个
// 最小 `ProviderAvailabilityPort`）。
//
// 本文件只做“胶水”，不重新实现任何一方已有的状态机：
//   1. 把一个结构兼容 #330/#332 的 `request(method, params)` RPC 端口，适配成 #333
//      所需的类型安全 `ProviderAvailabilityPort`——把 #330 的四态
//      (`ready`/`not_installed`/`not_logged_in`/`unknown`) 映射成 #333 的四态标签
//      (`available`/`not-installed`/`needs-login`/`unavailable`)，再用它构造一个
//      `ProviderAvailabilityController` 实例，直接复用其既有刷新/防抖/防乱序逻辑。
//   2. 独立维护总谱快照（`metre.board.snapshot`）自己的六态读取状态机
//      (`loading`/`ready`/`stale`/`locked`/`unsupported`/`error`)——#332 的
//      `MetreBoardClient` 本身只负责把失败归类成四种 `MetreBoardRpcError.kind`，
//      不维护任何有状态的“最后一次总谱”视图，这正是本门面补的那一层，并带一个
//      基于请求序号的刷新防重入闭环（并发调用共享同一个进行中的请求；一个更早
//      发起却更晚返回的响应会被静默丢弃，不会覆盖更新的结果）。
//   3. 统一响应网关连接状态变化（一个结构兼容 `GatewayClient.getState()`/`onState()`
//      的最小端口，本文件不 import 具体的 `GatewayClient` 实现）：`connected` 时对
//      外部引擎可用性与总谱快照各触发一次刷新；`disconnected`/`reconnecting` 时总谱
//      保留上一次快照原样但标记为 `stale`，绝不清空用户正在看的数据（除非已经处于
//      `locked` 态——安全态优先，连接抖动不会把它降级回 `stale`）；总谱 RPC 返回
//      Metre 锁定错误（`MetreBoardRpcError.kind === "locked"`）时立即清空总谱快照，
//      防止已锁定会话继续在界面上展示上一次的敏感数据。
//
// 范围边界：严格新增这一个模块（及其测试），不 import、不接线 `components/metre-app.ts`、
// `main.ts`，也不改动任何已有 transport/controller 文件——只读取它们已导出的类型与类。
// 零 DOM 全局依赖（window./document.）、零 `any`、零凭据字面量、零第三方品牌词。

import {
  ProviderAvailabilityClient,
  type ProviderAvailabilitySnapshot as TransportProviderSnapshot,
  type ProviderAvailabilityStatus as TransportProviderStatus,
} from "../transport/provider-availability-client.js";
import {
  MetreBoardClient,
  MetreBoardRpcError,
  type MetreBoardScope,
  type MetreBoardSnapshot,
} from "../transport/metre-board-client.js";
import {
  ProviderAvailabilityController,
  type ExternalProviderName,
  type ProviderAvailabilityPort,
  type ProviderAvailabilitySnapshot as ControllerProviderSnapshot,
  type ProviderAvailabilityState,
  type ProviderBackendStatus,
  type ProviderCatalogSnapshot,
  type ProviderMenuEntry,
} from "./provider-availability-controller.js";

/**
 * Minimal RPC port this facade depends on. Structurally identical to both
 * `ProviderAvailabilityRpc` (#330) and `MetreBoardRpc` (#332), so the same
 * injected object can back both inner clients without a cast.
 */
export interface LiveShellRpcPort {
  request(method: string, params?: Readonly<Record<string, unknown>>): Promise<unknown>;
}

export type LiveShellConnectionState = "disconnected" | "connecting" | "connected" | "reconnecting";

/**
 * Minimal DI port this facade depends on for gateway connection-state
 * awareness. Structurally compatible with `GatewayClient.getState()`/
 * `.onState()` -- this file never imports the concrete `GatewayClient`
 * implementation, the same minimal-port convention every sibling
 * transport/controller module in this tree already follows.
 */
export interface LiveShellConnectionPort {
  getState(): LiveShellConnectionState;
  onState(listener: (state: LiveShellConnectionState) => void): () => void;
}

const TRANSPORT_TO_BACKEND_STATUS: Readonly<Record<TransportProviderStatus, ProviderBackendStatus>> =
  Object.freeze({
    ready: "available",
    not_logged_in: "needs-login",
    not_installed: "not-installed",
    unknown: "unavailable",
  });

/** Pure projection: #330's transport-level four-state status -> #333's engine-menu four-state status. */
export function mapTransportStatusToBackend(status: TransportProviderStatus): ProviderBackendStatus {
  return TRANSPORT_TO_BACKEND_STATUS[status];
}

/** Pure projection: one #330 transport snapshot -> one #333 controller snapshot. */
export function toControllerProviderSnapshot(
  snapshot: TransportProviderSnapshot,
): ControllerProviderSnapshot {
  return { provider: snapshot.provider, status: mapTransportStatusToBackend(snapshot.status) };
}

/**
 * Minimal shape this facade needs from a #330 `ProviderAvailabilityClient` to
 * build the #333 port adapter below. A plain interface (not the concrete
 * class) so tests can inject a lightweight fake instead of a real client.
 */
export interface ProviderAvailabilitySource {
  getCatalog(): Promise<readonly TransportProviderSnapshot[]>;
  getProviderAvailability(provider: ExternalProviderName): Promise<TransportProviderSnapshot>;
}

/**
 * Adapts a #330 `ProviderAvailabilityClient` (or any structurally compatible
 * fake) into the type-safe `ProviderAvailabilityPort` that #333's
 * `ProviderAvailabilityController` depends on.
 */
export function createProviderAvailabilityPort(source: ProviderAvailabilitySource): ProviderAvailabilityPort {
  return {
    async listProviders(): Promise<ProviderCatalogSnapshot> {
      const catalog = await source.getCatalog();
      return catalog.map(toControllerProviderSnapshot);
    },
    async getProviderStatus(provider: ExternalProviderName): Promise<ControllerProviderSnapshot> {
      const snapshot = await source.getProviderAvailability(provider);
      return toControllerProviderSnapshot(snapshot);
    },
  };
}

export type LiveBoardLoadState = "loading" | "ready" | "stale" | "locked" | "unsupported" | "error";

export interface LiveBoardState {
  readonly loadState: LiveBoardLoadState;
  /** Last known-good snapshot. Cleared only on a Metre-lock rejection; every other path preserves it. */
  readonly snapshot: MetreBoardSnapshot | null;
  readonly errorMessage: string | null;
}

const INITIAL_BOARD_STATE: LiveBoardState = Object.freeze({
  loadState: "loading",
  snapshot: null,
  errorMessage: null,
});

export interface LiveShellFacadeOptions {
  readonly rpc: LiveShellRpcPort;
  readonly connection: LiveShellConnectionPort;
  /** Injectable clock, forwarded to both inner clients/controller for deterministic tests. Defaults to wall-clock time. */
  readonly now?: () => number;
  /** Forwarded to the inner `ProviderAvailabilityController`'s refresh debounce. Defaults to that controller's own default. */
  readonly providerDebounceMs?: number;
  /** Forwarded to the inner #330 `ProviderAvailabilityClient`'s cache TTL. Defaults to that client's own default. */
  readonly providerCacheTtlMs?: number;
  /** Forwarded to every `metre.board.snapshot` request issued by this facade. */
  readonly boardScope?: MetreBoardScope;
}

/**
 * Pure-logic (no DOM) facade bridging #330 (provider-availability transport),
 * #332 (metre-board transport), and #333 (provider-availability controller)
 * into one real-time data source for a later host component. Exposes the
 * same two-method `hostConnected()`/`hostDisconnected()` lifecycle shape as a
 * Lit `ReactiveController`, without this module importing `lit` itself --
 * the same convention `ProviderAvailabilityController` already follows.
 */
export class LiveShellFacade {
  private readonly connection: LiveShellConnectionPort;
  private readonly boardScope: MetreBoardScope | undefined;

  private readonly providerController: ProviderAvailabilityController;
  private readonly boardClient: MetreBoardClient;

  private boardState: LiveBoardState = INITIAL_BOARD_STATE;
  private readonly boardListeners = new Set<(state: LiveBoardState) => void>();

  private latestBoardSeq = 0;
  private boardInFlight: Promise<void> | null = null;

  private unsubscribeConnection: (() => void) | null = null;
  private disposed = false;

  constructor(options: LiveShellFacadeOptions) {
    this.connection = options.connection;
    this.boardScope = options.boardScope;

    const clientOptions: { ttlMs?: number } = {};
    if (options.providerCacheTtlMs !== undefined) {
      clientOptions.ttlMs = options.providerCacheTtlMs;
    }
    const clientPorts: { rpc: LiveShellRpcPort; now?: () => number } = { rpc: options.rpc };
    if (options.now !== undefined) {
      clientPorts.now = options.now;
    }
    const providerAvailabilityClient = new ProviderAvailabilityClient(clientPorts, clientOptions);

    const controllerOptions: {
      port: ProviderAvailabilityPort;
      now?: () => number;
      debounceMs?: number;
    } = { port: createProviderAvailabilityPort(providerAvailabilityClient) };
    if (options.now !== undefined) {
      controllerOptions.now = options.now;
    }
    if (options.providerDebounceMs !== undefined) {
      controllerOptions.debounceMs = options.providerDebounceMs;
    }
    this.providerController = new ProviderAvailabilityController(controllerOptions);
    this.boardClient = new MetreBoardClient({ rpc: options.rpc });
  }

  getProviderState(): ProviderAvailabilityState {
    return this.providerController.getState();
  }

  getProviderMenuEntries(): readonly ProviderMenuEntry[] {
    return this.providerController.getMenuEntries();
  }

  onProviderStateChange(listener: (state: ProviderAvailabilityState) => void): () => void {
    return this.providerController.onStateChange(listener);
  }

  getBoardState(): LiveBoardState {
    return this.boardState;
  }

  onBoardStateChange(listener: (state: LiveBoardState) => void): () => void {
    this.boardListeners.add(listener);
    return () => this.boardListeners.delete(listener);
  }

  /**
   * ReactiveController 形状的生命周期钩子：启动下游的外部引擎可用性控制器、订阅
   * 网关连接状态变化，并按当前连接状态做一次初始同步（已连接则各触发一次刷新；
   * 未连接/重连中则总谱标记为 stale）。安全调用多次：重复调用先清理旧订阅。
   */
  hostConnected(): void {
    this.disposed = false;
    this.unsubscribeConnection?.();
    this.unsubscribeConnection = this.connection.onState((state) => {
      this.handleConnectionState(state);
    });
    this.handleConnectionState(this.connection.getState());
  }

  /** 停止监听连接状态、停掉下游控制器，并清空所有监听者。之后的 refresh 调用均为空操作。 */
  hostDisconnected(): void {
    this.disposed = true;
    this.unsubscribeConnection?.();
    this.unsubscribeConnection = null;
    this.providerController.hostDisconnected();
    this.boardListeners.clear();
  }

  /** Alias for `hostDisconnected()`, for callers that are not themselves a ReactiveController host. */
  dispose(): void {
    this.hostDisconnected();
  }

  private handleConnectionState(state: LiveShellConnectionState): void {
    if (this.disposed) {
      return;
    }
    if (state === "connected") {
      void this.providerController.refresh();
      void this.refreshBoard();
      return;
    }
    if (state === "disconnected" || state === "reconnecting") {
      this.markBoardStale();
    }
  }

  private markBoardStale(): void {
    if (this.boardState.loadState === "locked") {
      // 安全态优先：已锁定的总谱不因连接抖动而降级回 stale，必须重新走一次真实的
      // RPC 校验（由下一次 connected 事件触发）才能回到非锁定态。
      return;
    }
    if (this.boardState.snapshot === null) {
      // 从未成功读取过总谱（仍是初始 loading，或此前一直失败），没有旧数据可
      // “保留”，连接抖动不应凭空造出一个 stale 态；保持原状，等下一次
      // connected 事件触发真正的刷新。
      return;
    }
    this.setBoardState({ ...this.boardState, loadState: "stale", errorMessage: null });
  }

  /**
   * 刷新一次总谱快照。并发调用共享同一个进行中的请求（刷新防重入）；只有仍是
   * “最新一次发起”的那次请求，其结果才会被应用——一个更早发起却更晚返回的响应
   * 会被静默丢弃，不会用过期数据覆盖更新的结果。
   */
  async refreshBoard(): Promise<void> {
    if (this.disposed) {
      return;
    }
    if (this.boardInFlight) {
      return this.boardInFlight;
    }
    const seq = ++this.latestBoardSeq;
    if (this.boardState.snapshot === null && this.boardState.loadState !== "locked") {
      this.setBoardState({ ...this.boardState, loadState: "loading" });
    }
    const request = this.runBoardRefresh(seq);
    this.boardInFlight = request;
    try {
      await request;
    } finally {
      if (this.boardInFlight === request) {
        this.boardInFlight = null;
      }
    }
  }

  private async runBoardRefresh(seq: number): Promise<void> {
    try {
      const snapshot = await this.boardClient.getSnapshot(this.boardScope);
      if (!this.isCurrentBoardRequest(seq)) {
        return;
      }
      this.setBoardState({ loadState: "ready", snapshot, errorMessage: null });
    } catch (error) {
      if (!this.isCurrentBoardRequest(seq)) {
        return;
      }
      this.applyBoardFailure(error);
    }
  }

  private isCurrentBoardRequest(seq: number): boolean {
    return !this.disposed && seq === this.latestBoardSeq;
  }

  private applyBoardFailure(error: unknown): void {
    if (error instanceof MetreBoardRpcError) {
      switch (error.kind) {
        case "locked":
          // 防泄漏：立即清空快照，绝不保留锁定前的任何一次总谱内容。
          this.setBoardState({ loadState: "locked", snapshot: null, errorMessage: error.message });
          return;
        case "not_supported":
          this.setBoardState({ ...this.boardState, loadState: "unsupported", errorMessage: error.message });
          return;
        case "disconnected":
          this.setBoardState({ ...this.boardState, loadState: "stale", errorMessage: error.message });
          return;
        case "invalid_payload":
          break;
      }
    }
    const message = error instanceof Error ? error.message : String(error);
    if (this.boardState.snapshot) {
      this.setBoardState({ ...this.boardState, loadState: "stale", errorMessage: message });
    } else {
      this.setBoardState({ ...this.boardState, loadState: "error", errorMessage: message });
    }
  }

  private setBoardState(next: LiveBoardState): void {
    this.boardState = next;
    if (this.disposed) {
      return;
    }
    for (const listener of this.boardListeners) {
      listener(this.boardState);
    }
  }
}
