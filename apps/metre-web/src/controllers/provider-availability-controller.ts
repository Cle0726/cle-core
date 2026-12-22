// K8-3/K8-2 外部引擎可用性状态控制器：通过最小依赖注入端口
// `ProviderAvailabilityPort` 拉取外部引擎（claude/codex/antigravity）目录与单引擎状态，
// 管理加载态、断连保旧快照（标记 stale）、强制刷新防抖与请求序号防乱序覆写，并提供纯
// 函数把后端四态可用性映射为引擎菜单消费的徽标 / 中文提示 / 是否可立即启动开关。
//
// 范围说明：本文件及其配套测试是这个 PR 的全部范围。不 import 尚未合入的 `#330`，不接线
// 到 `metre-app.ts`、`components/engine-menu/` 或 `transport/` 已有文件 —— 真正的后端端口
// 实现（gateway RPC 调用）留给后续 PR 注入 `ProviderAvailabilityPort`。零凭据、零 DOM 全局
// 依赖（window./document.）、零 `any`、零第三方品牌词（徽标与中文提示只谈抽象的"外部引擎"
// 状态，不提具体产品名字）。

export type ExternalProviderName = "claude" | "codex" | "antigravity";

/** Backend's four-state availability verdict for one external provider. */
export type ProviderBackendStatus = "available" | "needs-login" | "not-installed" | "unavailable";

/**
 * Per-provider capability flags mirroring the backend's
 * `ExternalProviderCapabilities` (K8-3 W4). `null` when the source snapshot
 * did not carry them (e.g. a degraded/unknown-method fallback).
 */
export interface ProviderCapabilities {
  readonly supportsEffort: boolean;
  readonly supportsInterject: boolean;
  readonly supportsModelSelection: boolean;
  readonly supportsApproval: boolean;
}

export interface ProviderAvailabilitySnapshot {
  readonly provider: ExternalProviderName;
  readonly status: ProviderBackendStatus;
  /** Real, backend-validated model ids for this provider; empty when it has none selectable or the source didn't carry them. */
  readonly models?: readonly string[];
  readonly capabilities?: ProviderCapabilities | null;
}

export type ProviderCatalogSnapshot = readonly ProviderAvailabilitySnapshot[];

/**
 * Minimal dependency-injection port this controller depends on. A real
 * implementation (backed by a gateway RPC call) is injected by a later PR;
 * tests supply a lightweight fake. Deliberately does not import any
 * not-yet-merged transport module.
 */
export interface ProviderAvailabilityPort {
  listProviders(): Promise<ProviderCatalogSnapshot>;
  getProviderStatus(provider: ExternalProviderName): Promise<ProviderAvailabilitySnapshot>;
}

/**
 * Thrown by a `ProviderAvailabilityPort` to signal that this build/environment
 * does not support the external-engine bridge at all -- a hard degrade,
 * distinct from a transient fetch failure that should fall back to the last
 * known-good snapshot.
 */
export class ProviderAvailabilityUnsupportedError extends Error {
  constructor(message = "外部引擎桥接在当前环境不受支持") {
    super(message);
    this.name = "ProviderAvailabilityUnsupportedError";
  }
}

export type ProviderAvailabilityLoadState =
  | "idle"
  | "loading"
  | "ready"
  | "stale"
  | "unsupported"
  | "error";

export interface ProviderAvailabilityState {
  readonly loadState: ProviderAvailabilityLoadState;
  /** Last known-good catalog snapshot; retained (not cleared) through a "stale" transition. */
  readonly catalog: ProviderCatalogSnapshot;
  readonly errorMessage: string | null;
}

const INITIAL_STATE: ProviderAvailabilityState = Object.freeze({
  loadState: "idle",
  catalog: [],
  errorMessage: null,
});

/** Engine-menu-facing badge for one provider; mirrors the backend's four states 1:1 today. */
export type ProviderMenuBadge = "available" | "needs-login" | "not-installed" | "unavailable";

export interface ProviderMenuEntry {
  readonly provider: ExternalProviderName;
  readonly badge: ProviderMenuBadge;
  /** Chinese hint naming only the abstract state -- never a specific engine's brand name. */
  readonly hintZh: string;
  readonly canLaunchNow: boolean;
  /** Carried through from the snapshot unchanged; empty when the source didn't carry models. */
  readonly models: readonly string[];
  readonly capabilities: ProviderCapabilities | null;
}

const HINT_ZH: Readonly<Record<ProviderBackendStatus, string>> = Object.freeze({
  available: "可用，可立即启动",
  "needs-login": "请先登录外部引擎",
  "not-installed": "请先安装并登录外部引擎",
  unavailable: "请检查本机网关与登录状态",
});

/**
 * Pure projection: backend status -> engine-menu badge. 1:1 today; kept as
 * its own function (rather than inlined) so the mapping can diverge later
 * without touching callers.
 */
export function describeProviderBadge(status: ProviderBackendStatus): ProviderMenuBadge {
  return status;
}

/** Pure projection: backend status -> Chinese hint text, naming only the abstract state. */
export function describeProviderHintZh(status: ProviderBackendStatus): string {
  return HINT_ZH[status];
}

/** True only when the provider can be launched immediately with no further user action. */
export function canLaunchProviderNow(status: ProviderBackendStatus): boolean {
  return status === "available";
}

/** Pure projection: one backend snapshot -> one engine-menu entry. */
export function toProviderMenuEntry(snapshot: ProviderAvailabilitySnapshot): ProviderMenuEntry {
  return {
    provider: snapshot.provider,
    badge: describeProviderBadge(snapshot.status),
    hintZh: describeProviderHintZh(snapshot.status),
    canLaunchNow: canLaunchProviderNow(snapshot.status),
    models: snapshot.models ?? [],
    capabilities: snapshot.capabilities ?? null,
  };
}

/** Pure projection: a full catalog snapshot -> engine-menu entries, in catalog order. */
export function toProviderMenuEntries(
  catalog: ProviderCatalogSnapshot,
): readonly ProviderMenuEntry[] {
  return catalog.map(toProviderMenuEntry);
}

function mergeProviderSnapshot(
  catalog: ProviderCatalogSnapshot,
  snapshot: ProviderAvailabilitySnapshot,
): ProviderCatalogSnapshot {
  const index = catalog.findIndex((entry) => entry.provider === snapshot.provider);
  if (index === -1) {
    return [...catalog, snapshot];
  }
  const next = catalog.slice();
  next[index] = snapshot;
  return next;
}

export interface ProviderAvailabilityControllerOptions {
  readonly port: ProviderAvailabilityPort;
  /** Caller-supplied clock so debounce math is deterministic in tests; defaults to wall-clock time. */
  readonly now?: () => number;
  /** Minimum interval between two force-refresh calls before the second one is folded into the first's in-flight request. Defaults to 500ms. */
  readonly debounceMs?: number;
}

/**
 * Pure-logic (no DOM) controller tracking the external-engine catalog's
 * availability. Host components (a later PR) drive it by calling
 * `hostConnected()` / `hostDisconnected()` -- the same two-method shape as a
 * Lit `ReactiveController`, without this module importing `lit` itself.
 */
export class ProviderAvailabilityController {
  private readonly port: ProviderAvailabilityPort;
  private readonly now: () => number;
  private readonly debounceMs: number;

  private state: ProviderAvailabilityState = INITIAL_STATE;
  private readonly listeners = new Set<(state: ProviderAvailabilityState) => void>();
  private latestRequestSeq = 0;
  private inFlight: Promise<void> | null = null;
  private lastRefreshStartedAt = -Infinity;
  private disposed = false;

  constructor(options: ProviderAvailabilityControllerOptions) {
    this.port = options.port;
    this.now = options.now ?? (() => Date.now());
    this.debounceMs = options.debounceMs ?? 500;
  }

  getState(): ProviderAvailabilityState {
    return this.state;
  }

  getMenuEntries(): readonly ProviderMenuEntry[] {
    return toProviderMenuEntries(this.state.catalog);
  }

  onStateChange(listener: (state: ProviderAvailabilityState) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /**
   * ReactiveController-shaped lifecycle hook: a host calls this once on
   * connect to kick off the initial load. Safe to call more than once --
   * subsequent calls behave like `refresh()`.
   */
  hostConnected(): void {
    void this.refresh();
  }

  /**
   * ReactiveController-shaped lifecycle hook: stops this controller from
   * applying any still-in-flight response and drops all listeners. Further
   * calls to `refresh()`/`refreshProvider()` after this are no-ops.
   */
  hostDisconnected(): void {
    this.disposed = true;
    this.listeners.clear();
  }

  /** Alias for `hostDisconnected()`, for callers that are not themselves a ReactiveController host. */
  dispose(): void {
    this.hostDisconnected();
  }

  /**
   * Refreshes the full provider catalog. Two calls within `debounceMs` of
   * each other collapse onto the same in-flight request (the second call's
   * returned promise resolves alongside the first's; no second network call
   * is made). A response is only applied if no newer `refresh()` (or
   * `refreshProvider()`) call has started since -- an out-of-order/late
   * response is silently discarded.
   */
  async refresh(): Promise<void> {
    if (this.disposed) {
      return;
    }
    const now = this.now();
    if (this.inFlight && now - this.lastRefreshStartedAt < this.debounceMs) {
      return this.inFlight;
    }
    const seq = this.beginRequest(now);
    // Loading listeners may synchronously refresh or tear down the host.
    let resolve!: (request: Promise<void>) => void;
    const promise = new Promise<void>((done) => { resolve = done; });
    this.inFlight = promise;
    try {
      resolve(this.runCatalogRefresh(seq));
      await promise;
    } finally {
      if (this.inFlight === promise) {
        this.inFlight = null;
      }
    }
  }

  /**
   * Refreshes a single provider's status and folds it into the current
   * catalog snapshot (replacing that provider's entry, or appending it when
   * not already present). Shares the same request-sequence counter as
   * `refresh()`, so a `refreshProvider()` that resolves after a later
   * `refresh()`/`refreshProvider()` has started is discarded the same way.
   */
  async refreshProvider(provider: ExternalProviderName): Promise<void> {
    if (this.disposed) {
      return;
    }
    // This check supersedes the catalog response, so it cannot serve a later refresh.
    this.inFlight = null;
    const seq = this.beginRequest(this.now());
    try {
      const snapshot = await this.port.getProviderStatus(provider);
      if (!this.isCurrent(seq)) {
        return;
      }
      this.applySuccess(mergeProviderSnapshot(this.state.catalog, snapshot));
    } catch (error) {
      if (!this.isCurrent(seq)) {
        return;
      }
      this.applyFailure(error);
    }
  }

  private beginRequest(now: number): number {
    this.lastRefreshStartedAt = now;
    this.latestRequestSeq += 1;
    return this.latestRequestSeq;
  }

  private isCurrent(seq: number): boolean {
    return !this.disposed && seq === this.latestRequestSeq;
  }

  private async runCatalogRefresh(seq: number): Promise<void> {
    if (this.state.catalog.length === 0) {
      this.setState({ ...this.state, loadState: "loading" });
    }
    if (!this.isCurrent(seq)) {
      return;
    }
    try {
      const catalog = await this.port.listProviders();
      if (!this.isCurrent(seq)) {
        return;
      }
      this.applySuccess(catalog);
    } catch (error) {
      if (!this.isCurrent(seq)) {
        return;
      }
      this.applyFailure(error);
    }
  }

  private applySuccess(catalog: ProviderCatalogSnapshot): void {
    this.setState({ loadState: "ready", catalog, errorMessage: null });
  }

  private applyFailure(error: unknown): void {
    if (error instanceof ProviderAvailabilityUnsupportedError) {
      this.setState({ loadState: "unsupported", catalog: [], errorMessage: error.message });
      return;
    }
    const message = error instanceof Error ? error.message : String(error);
    if (this.state.catalog.length > 0) {
      this.setState({ ...this.state, loadState: "stale", errorMessage: message });
    } else {
      this.setState({ ...this.state, loadState: "error", errorMessage: message });
    }
  }

  private setState(next: ProviderAvailabilityState): void {
    this.state = next;
    if (this.disposed) {
      return;
    }
    for (const listener of this.listeners) {
      listener(this.state);
    }
  }
}
