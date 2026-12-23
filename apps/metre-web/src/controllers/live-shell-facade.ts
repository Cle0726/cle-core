// K8-3/K8-4：实时模式数据门面 `LiveShellFacade`，纯组合四个已合入 `gh/main` 的模块：
//   - `transport/provider-availability-client.ts`（#330，`agents.bridge.*` 可用性 RPC 客户端）
//   - `transport/metre-board-client.ts`（#332，`metre.board.*` 总谱只读 RPC 客户端）
//   - `controllers/provider-availability-controller.ts`（#333，外部引擎可用性控制器）
//   - `controllers/board-controller.ts`（#342，总谱六态 ReactiveController 单一真相源）
//
// 本模块只做胶水与连接生命周期编排，绝不重复实现总谱或引擎状态机：
//   1. `createProviderAvailabilityPort` 将 #330 的四态适配到 #333 的 `ProviderAvailabilityPort`。
//   2. `createMetreBoardPort` 将 #332 的 `MetreBoardClient`（异常式错误分类）适配到 #342 的
//      `MetreBoardPort`（`MetreBoardResult<T>` 契约），让 `BoardController` 统一负责六态
//      （`loading`/`ready`/`stale`/`locked`/`unsupported`/`error`）、乱序 `requestSeq` 丢弃、
//      锁屏清空敏感快照、断连保旧 `stale`、紧急度排序、筛选视图与定时/事件驱动刷新。
//   3. 统一订阅网关连接状态（最小 `LiveShellConnectionPort`，不直接 import `GatewayClient`）：
//      首次 `connected` 启动 `BoardController` 生命周期并刷新两侧数据源；重连时立即刷新；
//      断连/重连中若总谱已有快照且未锁定，经由 `BoardController` 降级为 `stale` 保旧
//      （安全态优先：`locked` 绝不被连接抖动降级回 `stale`）。
//
// 范围边界：严格仅本文件及同目录单测，不触碰 `metre-app.ts`/`main.ts`/已有 transport 或
// controller 文件；零 DOM 全局依赖、零 `any`、零凭据字面量、零第三方品牌词。

import type { ReactiveController, ReactiveControllerHost } from "lit";
import { provideShellBoard } from "../boot/844-ensemble-board.js";
import {
  ProviderAvailabilityClient,
  type ProviderAvailabilitySnapshot as TransportProviderSnapshot,
  type ProviderAvailabilityStatus as TransportProviderStatus,
} from "../transport/provider-availability-client.js";
import {
  MetreBoardClient,
  MetreBoardRpcError,
  type MetreBoardPlanStepView as TransportBoardPlanStep,
  type MetreBoardScope as TransportBoardScope,
  type MetreBoardSnapshot as TransportBoardSnapshot,
  type MetreBoardVoiceView as TransportBoardVoice,
} from "../transport/metre-board-client.js";
import {
  BoardController,
  type BoardControllerSchedulerPort,
  type BoardControllerState,
  type MetreBoardFailureReason,
  type MetreBoardPlanStateView,
  type MetreBoardPort,
  type MetreBoardResult,
  type MetreBoardScope,
  type MetreBoardSnapshotView,
  type MetreBoardVoiceView,
} from "./board-controller.js";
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
 * `ProviderAvailabilityRpc` (#330) and `MetreBoardRpc` (#332), so one
 * injected object backs both inner clients without casting.
 */
export interface LiveShellRpcPort {
  request(method: string, params?: Readonly<Record<string, unknown>>): Promise<unknown>;
}

export type LiveShellConnectionState = "disconnected" | "connecting" | "connected" | "reconnecting";

/**
 * Minimal DI port for gateway connection-state awareness. Structurally
 * compatible with `GatewayClient.getState()` / `.onState()` without importing
 * the concrete `GatewayClient` implementation.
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
  return {
    provider: snapshot.provider,
    status: mapTransportStatusToBackend(snapshot.status),
    models: snapshot.models,
    capabilities: snapshot.capabilities,
  };
}

/** Minimal shape needed from #330 `ProviderAvailabilityClient` for DI and unit tests. */
export interface ProviderAvailabilitySource {
  getCatalog(): Promise<readonly TransportProviderSnapshot[]>;
  getProviderAvailability(provider: ExternalProviderName): Promise<TransportProviderSnapshot>;
}

/** Adapts a #330 `ProviderAvailabilityClient` into #333's `ProviderAvailabilityPort`. */
export function createProviderAvailabilityPort(
  source: ProviderAvailabilitySource,
): ProviderAvailabilityPort {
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

/** Minimal shape needed from #332 `MetreBoardClient` for DI and unit tests. */
export interface MetreBoardSource {
  getSnapshot(scope?: TransportBoardScope): Promise<TransportBoardSnapshot>;
  getPendingCount(scope?: TransportBoardScope): Promise<number>;
  getExternalVoices(scope?: TransportBoardScope): Promise<readonly TransportBoardVoice[]>;
}

function mapPlanState(state: TransportBoardPlanStep["state"]): MetreBoardPlanStateView {
  switch (state) {
    case "done":
      return "completed";
    case "active":
      return "in_progress";
    case "pending":
    case "stuck":
      return "pending";
  }
}

/** Pure projection: #332 transport snapshot -> #342 `BoardController` snapshot view. */
export function toBoardSnapshotView(snapshot: TransportBoardSnapshot): MetreBoardSnapshotView {
  return {
    generatedAt: snapshot.generatedAt,
    voices: snapshot.voices,
    plan: snapshot.plan.map((step) => ({
      id: step.id,
      text: step.text,
      state: mapPlanState(step.state),
    })),
    pending: snapshot.pending,
    changes: snapshot.changes,
    measures: snapshot.measures,
    errors: snapshot.errors,
    usage: snapshot.usage,
    rawCount: snapshot.rawCount,
    lastSequence: snapshot.lastSequence,
  };
}

function toBoardFailure(error: unknown): {
  readonly ok: false;
  readonly reason: MetreBoardFailureReason;
  readonly messageZh: string;
} {
  if (error instanceof MetreBoardRpcError) {
    switch (error.kind) {
      case "locked":
        return { ok: false, reason: "locked", messageZh: error.message };
      case "not_supported":
        return { ok: false, reason: "unsupported", messageZh: error.message };
      case "invalid_payload":
        return { ok: false, reason: "invalid_payload", messageZh: error.message };
      case "disconnected":
        return { ok: false, reason: "error", messageZh: error.message };
    }
  }
  const messageZh = error instanceof Error ? error.message : String(error);
  return { ok: false, reason: "error", messageZh };
}

function toTransportScope(scope?: MetreBoardScope): TransportBoardScope | undefined {
  if (!scope) {
    return undefined;
  }
  const out: { threadIds?: readonly string[]; parentThreadId?: string } = {};
  if (scope.threadIds !== undefined) {
    out.threadIds = scope.threadIds;
  }
  if (scope.parentThreadId !== undefined) {
    out.parentThreadId = scope.parentThreadId;
  }
  return out;
}

export interface MetreBoardPortAdapterOptions {
  readonly connection?: LiveShellConnectionPort;
  readonly now?: () => number;
}

/**
 * Adapts a #332 `MetreBoardClient` (exception-based) into #342 `BoardController`'s
 * result-based `MetreBoardPort`. When an optional `connection` port reports
 * a state other than connected, calls short-circuit to a typed failure so
 * `BoardController` degrades an existing snapshot to `stale` without issuing
 * futile transport calls.
 */
export function createMetreBoardPort(
  source: MetreBoardSource,
  options: MetreBoardPortAdapterOptions = {},
): MetreBoardPort {
  const now = options.now ?? (() => Date.now());
  const connection = options.connection;

  const isOffline = (): boolean => connection !== undefined && connection.getState() !== "connected";

  async function run<T>(task: () => Promise<T>): Promise<MetreBoardResult<T>> {
    if (isOffline()) {
      return { ok: false, reason: "error", messageZh: "网关未连接" };
    }
    try {
      const data = await task();
      if (isOffline()) {
        return { ok: false, reason: "error", messageZh: "网关未连接" };
      }
      return { ok: true, data, fetchedAt: now() };
    } catch (error) {
      return toBoardFailure(error);
    }
  }

  return {
    fetchSnapshot(scope?: MetreBoardScope): Promise<MetreBoardResult<MetreBoardSnapshotView>> {
      return run(async () => toBoardSnapshotView(await source.getSnapshot(toTransportScope(scope))));
    },
    fetchPendingCount(scope?: MetreBoardScope): Promise<MetreBoardResult<number>> {
      return run(() => source.getPendingCount(toTransportScope(scope)));
    },
    fetchExternalVoices(
      scope?: MetreBoardScope,
    ): Promise<MetreBoardResult<readonly MetreBoardVoiceView[]>> {
      return run(() => source.getExternalVoices(toTransportScope(scope)));
    },
  };
}

export interface LiveShellFacadeOptions {
  readonly rpc: LiveShellRpcPort;
  readonly connection: LiveShellConnectionPort;
  /** Optional Lit host to notify whenever composed controllers request an update. */
  readonly host?: ReactiveControllerHost;
  /** Injectable clock forwarded to inner clients and controllers for deterministic tests. */
  readonly now?: () => number;
  /** Forwarded to `ProviderAvailabilityController` refresh debounce. */
  readonly providerDebounceMs?: number;
  /** Forwarded to #330 `ProviderAvailabilityClient` cache TTL. */
  readonly providerCacheTtlMs?: number;
  /** Forwarded to #342 `BoardController` scope. */
  readonly boardScope?: MetreBoardScope;
  /** Resolves URL-selected children once their asynchronously loaded parents are known. */
  readonly resolveBoardScope?: (state: BoardControllerState) => MetreBoardScope | undefined;
  /** Forwarded to #342 `BoardController` periodic refresh interval. */
  readonly boardRefreshIntervalMs?: number;
  /** Injectable scheduler forwarded to #342 `BoardController` for deterministic timer tests. */
  readonly boardScheduler?: BoardControllerSchedulerPort;
}

/**
 * Pure-logic (no DOM) facade composing #330 + #333 (`ProviderAvailabilityController`)
 * and #332 + #342 (`BoardController`) under one connection-aware lifecycle.
 */
export class LiveShellFacade {
  private readonly removeBoardPort: () => void;
  private readonly connection: LiveShellConnectionPort;
  private readonly externalHost: ReactiveControllerHost | undefined;
  private readonly providerClient: ProviderAvailabilityClient;
  private readonly providerController: ProviderAvailabilityController;
  private readonly boardClient: MetreBoardClient;
  private readonly boardController: BoardController;
  private readonly resolveBoardScope: LiveShellFacadeOptions["resolveBoardScope"];
  private readonly boardListeners = new Set<(state: BoardControllerState) => void>();

  private unsubscribeConnection: (() => void) | null = null;
  private boardConnected = false;
  private providerNeedsRefresh = false;
  private disposed = false;

  constructor(options: LiveShellFacadeOptions) {
    this.connection = options.connection;
    this.resolveBoardScope = options.resolveBoardScope;
    this.externalHost = options.host;

    const providerClientOptions: { ttlMs?: number } = {};
    if (options.providerCacheTtlMs !== undefined) {
      providerClientOptions.ttlMs = options.providerCacheTtlMs;
    }
    const providerClientPorts: { rpc: LiveShellRpcPort; now?: () => number } = { rpc: options.rpc };
    if (options.now !== undefined) {
      providerClientPorts.now = options.now;
    }
    this.providerClient = new ProviderAvailabilityClient(providerClientPorts, providerClientOptions);

    const providerCtrlOptions: {
      port: ProviderAvailabilityPort;
      now?: () => number;
      debounceMs?: number;
    } = { port: createProviderAvailabilityPort(this.providerClient) };
    if (options.now !== undefined) {
      providerCtrlOptions.now = options.now;
    }
    if (options.providerDebounceMs !== undefined) {
      providerCtrlOptions.debounceMs = options.providerDebounceMs;
    }
    this.providerController = new ProviderAvailabilityController(providerCtrlOptions);

    this.boardClient = new MetreBoardClient({ rpc: options.rpc });
    const boardAdapterOptions: MetreBoardPortAdapterOptions = {
      connection: options.connection,
      ...(options.now !== undefined ? { now: options.now } : {}),
    };
    const boardPort = createMetreBoardPort(this.boardClient, boardAdapterOptions);

    const internalHost: ReactiveControllerHost = {
      addController: (_controller: ReactiveController) => {},
      removeController: (_controller: ReactiveController) => {},
      requestUpdate: () => {
        this.emitBoardUpdate();
      },
      updateComplete: Promise.resolve(true),
    };

    const boardPorts: {
      board: MetreBoardPort;
      scope?: MetreBoardScope;
      refreshIntervalMs?: number;
      scheduler?: BoardControllerSchedulerPort;
      now?: () => number;
    } = { board: { ...boardPort, invalidate: () => this.boardClient.invalidate() } };
    if (options.boardScope !== undefined) {
      boardPorts.scope = options.boardScope;
    }
    if (options.boardRefreshIntervalMs !== undefined) {
      boardPorts.refreshIntervalMs = options.boardRefreshIntervalMs;
    }
    if (options.boardScheduler !== undefined) {
      boardPorts.scheduler = options.boardScheduler;
    }
    if (options.now !== undefined) {
      boardPorts.now = options.now;
    }
    this.boardController = new BoardController(internalHost, boardPorts);
    this.removeBoardPort = provideShellBoard(
      options.rpc,
      () => this.getBoardState(),
      () => this.getBoardParentThreadId(),
    );
  }

  // --- Provider availability delegation (#333) ---------------------------------

  getProviderState(): ProviderAvailabilityState {
    return this.providerController.getState();
  }

  getProviderMenuEntries(): readonly ProviderMenuEntry[] {
    return this.providerController.getMenuEntries();
  }

  onProviderStateChange(listener: (state: ProviderAvailabilityState) => void): () => void {
    return this.providerController.onStateChange(listener);
  }

  refreshProviders(): Promise<void> {
    if (this.disposed) {
      return Promise.resolve();
    }
    return this.providerController.refresh();
  }

  // --- Board controller delegation (#342) --------------------------------------

  getBoardState(): BoardControllerState {
    if (this.resolveBoardScope && !this.disposed) {
      this.setBoardScope(this.resolveBoardScope(this.boardController.getState()));
    }
    return this.boardController.getState();
  }

  getBoardParentThreadId(): string | null {
    // Resolve the current selection even before the next snapshot has arrived.
    this.getBoardState();
    return this.boardController.getScope()?.parentThreadId?.trim() || null;
  }

  setBoardScope(scope?: MetreBoardScope): void {
    if (!this.disposed) {
      this.boardController.setScope(scope);
    }
  }

  onBoardStateChange(listener: (state: BoardControllerState) => void): () => void {
    this.boardListeners.add(listener);
    return () => this.boardListeners.delete(listener);
  }

  getFilteredVoices(): readonly MetreBoardVoiceView[] {
    return this.boardController.getFilteredVoices();
  }

  getTotalPendingCount(): number {
    return this.boardController.getTotalPendingCount();
  }

  setOnlyPending(onlyPending: boolean): void {
    this.boardController.setOnlyPending(onlyPending);
  }

  setExternalOnly(externalOnly: boolean): void {
    this.boardController.setExternalOnly(externalOnly);
  }

  notifyThreadEvent(): void {
    if (this.disposed) {
      return;
    }
    if (this.connection.getState() !== "connected") {
      return;
    }
    this.boardController.notifyThreadEvent();
  }

  refreshBoard(): Promise<void> {
    if (this.disposed) {
      return Promise.resolve();
    }
    return this.boardController.refreshNow();
  }

  // --- Lifecycle ---------------------------------------------------------------

  hostConnected(): void {
    if (this.disposed) {
      return;
    }
    this.unsubscribeConnection?.();
    this.unsubscribeConnection = this.connection.onState((state) => {
      this.handleConnectionState(state);
    });
    this.handleConnectionState(this.connection.getState());
  }

  hostDisconnected(): void {
    this.disposed = true;
    this.removeBoardPort();
    this.unsubscribeConnection?.();
    this.unsubscribeConnection = null;
    this.boardController.hostDisconnected();
    this.providerController.hostDisconnected();
    this.boardListeners.clear();
  }

  dispose(): void {
    this.hostDisconnected();
  }

  private handleConnectionState(state: LiveShellConnectionState): void {
    if (this.disposed) {
      return;
    }
    if (state === "connected") {
      if (this.providerNeedsRefresh) {
        // Reconnect may happen within the catalog TTL; the previous gateway's verdict is not fresh.
        this.providerClient.invalidate();
        this.providerNeedsRefresh = false;
      }
      void this.providerController.refresh();
      if (!this.boardConnected) {
        this.boardConnected = true;
        this.boardController.hostConnected();
      } else {
        void this.boardController.refreshNow();
      }
      return;
    }
    if (state === "disconnected" || state === "reconnecting") {
      this.boardClient.invalidate();
      this.providerNeedsRefresh = true;
      const current = this.boardController.getState();
      // 安全态优先：已锁定（locked）绝不因连接抖动降级回 stale；
      // 尚未获取过任何快照（snapshot === null）时也保持原状不造假 stale。
      if (current.status !== "locked" && current.snapshot !== null) {
        void this.boardController.refreshNow();
      }
    }
  }

  private emitBoardUpdate(): void {
    if (this.disposed) {
      return;
    }
    const state = this.boardController.getState();
    for (const listener of this.boardListeners) {
      listener(state);
    }
    this.externalHost?.requestUpdate();
  }
}
