// K8-3/K8-4 装配层：metre.board 只读总谱状态控制器。
//
// 本文件与同目录测试文件是本 PR 的全部范围：不碰 metre-app.ts、transport/ 或
// components/ 下任何已有文件。通过最小依赖注入端口 MetreBoardPort 驱动
// metre.board.snapshot / pendingCount / externalVoices 的拉取与定时/事件驱动
// 失效刷新，纯状态投影，零 DOM、零全局依赖、零品牌词。
//
// 状态机（四态 + loading）：
//   loading    正在读取：尚无任何快照时的初始态。
//   ready      已连接，快照新鲜。
//   stale      断连但保留断线前的旧总谱（不清空，不显示示例数据）。
//   locked     Metre 已锁定：清空敏感总谱数据，只保留锁定提示。
//   unsupported 旧网关不支持 metre.board.* 只读接口：优雅降级提示。
//   error      其他不可恢复错误。
//
// 乱序响应防护：每次发起拉取都带一个单调递增的 requestSeq；当响应返回时，只有
// 它仍是“最新一次发起的请求”才会被采纳，否则静默丢弃（旧请求慢于新请求回来
// 的经典竞态）。
//
// 事件驱动刷新：宿主收到 thread.event 节流后调用 notifyThreadEvent()，控制器
// 据此重新拉取（而不是自己监听事件总线——事件来源由宿主决定）。
//
// hostDisconnected() 清理所有定时器，防止内存泄漏。

import type { ReactiveController, ReactiveControllerHost } from "lit";

export type MetreBoardMarkView = "wait" | "fail" | "run" | "done";
export type MetreBoardPendingSourceView = "approval" | "user_question" | "unknown";
export type MetreBoardPlanStateView = "pending" | "in_progress" | "completed";

export interface MetreBoardUsageView {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly totalTokens: number;
  readonly points: number;
}

export interface MetreBoardVoiceView {
  readonly threadId: string;
  readonly parentThreadId: string | null;
  readonly title: string;
  readonly model: string | null;
  readonly external: boolean;
  readonly provider: string | null;
  readonly mark: MetreBoardMarkView;
  readonly status: string | null;
  readonly doing: boolean;
  readonly startedAt: number | null;
  readonly endedAt: number | null;
  readonly requestAt: number | null;
  readonly lastActiveAt?: number | null;
  readonly doingText?: string | null;
  readonly failReason?: string | null;
  readonly usage: MetreBoardUsageView;
}

export interface MetreBoardPendingView {
  readonly id: string;
  readonly threadId: string;
  readonly source: MetreBoardPendingSourceView;
  readonly summary: string;
  readonly createdAt: number | null;
}

export interface MetreBoardPlanStepView {
  readonly id: string;
  readonly text: string;
  readonly state: MetreBoardPlanStateView;
}

export interface MetreBoardChangeView {
  readonly threadId: string;
  readonly path: string;
  readonly added: number;
  readonly removed: number;
  readonly at: number | null;
}

export interface MetreBoardMeasureView {
  readonly id: string;
  readonly sequence: number;
  readonly threadId: string;
  readonly kind: string;
  readonly label: string;
  readonly at: number;
}

export interface MetreBoardErrorView {
  readonly threadId: string;
  readonly reason: string;
  readonly at: number;
  readonly kind: string;
}

export interface MetreBoardSnapshotView {
  readonly generatedAt: number;
  readonly voices: readonly MetreBoardVoiceView[];
  readonly plan: readonly MetreBoardPlanStepView[];
  readonly pending: readonly MetreBoardPendingView[];
  readonly changes: readonly MetreBoardChangeView[];
  readonly measures: readonly MetreBoardMeasureView[];
  readonly errors: readonly MetreBoardErrorView[];
  readonly infraErrors?: readonly MetreBoardErrorView[];
  readonly startedAt?: number | null;
  readonly counts?: {
    readonly total: number;
    readonly running: number;
    readonly done: number;
    readonly failed: number;
    readonly waiting: number;
    readonly returned: number;
  };
  readonly phase?: "before" | "run" | "wait" | "rest";
  readonly usage: MetreBoardUsageView;
  readonly rawCount: number;
  readonly lastSequence: number;
}

export type MetreBoardFailureReason = "unsupported" | "locked" | "invalid_payload" | "error";

export type MetreBoardResult<T> =
  | { readonly ok: true; readonly data: T; readonly fetchedAt: number }
  | { readonly ok: false; readonly reason: MetreBoardFailureReason; readonly messageZh: string };

export interface MetreBoardScope {
  readonly threadIds?: readonly string[];
  readonly parentThreadId?: string;
  readonly now?: number;
}

/**
 * Minimal dependency-injection port over the already-merged
 * `MetreBoardRpcClient` (ui/src/lib/metre-board-data/board-rpc-client.ts).
 * A real client instance satisfies this structurally; tests supply a
 * lightweight fake instead.
 */
export interface MetreBoardPort {
  invalidate?(): void;
  fetchSnapshot(scope?: MetreBoardScope): Promise<MetreBoardResult<MetreBoardSnapshotView>>;
  fetchPendingCount(scope?: MetreBoardScope): Promise<MetreBoardResult<number>>;
  fetchExternalVoices(scope?: MetreBoardScope): Promise<MetreBoardResult<readonly MetreBoardVoiceView[]>>;
}

/** Scheduler injection point so refresh-interval math is deterministic in tests; mirrors transport/gateway-client.ts's SchedulerPort shape. */
export interface BoardControllerSchedulerPort {
  setInterval(fn: () => void, delayMs: number): unknown;
  clearInterval(handle: unknown): void;
}

const DEFAULT_SCHEDULER: BoardControllerSchedulerPort = {
  setInterval: (fn, delayMs) => setInterval(fn, delayMs),
  clearInterval: (handle) => clearInterval(handle as ReturnType<typeof setInterval>),
};

export type BoardControllerStatus = "loading" | "ready" | "stale" | "locked" | "unsupported" | "error";

const UNSUPPORTED_MESSAGE_ZH = "当前内核版本暂不支持总谱只读接口";
const LOCKED_MESSAGE_ZH = "正式版中 Metre 需要先输入开发者密码解锁";
const STALE_MESSAGE_ZH = "连接已断开，显示断线前的数据";
const DEFAULT_REFRESH_INTERVAL_MS = 15_000;

/** 四态排序：等待审批 > 正在运行 > 出错 > 已完成（安静）。 */
const MARK_URGENCY_RANK: Readonly<Record<MetreBoardMarkView, number>> = Object.freeze({
  wait: 0,
  run: 1,
  fail: 2,
  done: 3,
});

export interface BoardControllerState {
  readonly status: BoardControllerStatus;
  readonly messageZh: string | null;
  /** The most recently retained good snapshot; survives into `stale`, is cleared for `locked`. */
  readonly snapshot: MetreBoardSnapshotView | null;
  readonly lastUpdatedAt: number | null;
  readonly onlyPending: boolean;
  readonly externalOnly: boolean;
}

export interface BoardControllerPorts {
  readonly board: MetreBoardPort;
  readonly scope?: MetreBoardScope;
  readonly refreshIntervalMs?: number;
  readonly scheduler?: BoardControllerSchedulerPort;
  readonly now?: () => number;
}

const INITIAL_STATE: BoardControllerState = Object.freeze({
  status: "loading",
  messageZh: null,
  snapshot: null,
  lastUpdatedAt: null,
  onlyPending: false,
  externalOnly: false,
});

function voiceUrgencyRank(voice: MetreBoardVoiceView): number {
  return MARK_URGENCY_RANK[voice.mark];
}

/** 按紧急度排序（等待审批 > 正在运行 > 出错 > 已完成），稳定排序不打乱同级原有顺序。 */
export function sortVoicesByUrgency(
  voices: readonly MetreBoardVoiceView[],
): readonly MetreBoardVoiceView[] {
  return voices
    .map((voice, index) => ({ voice, index }))
    .toSorted((a, b) => {
      const rankDiff = voiceUrgencyRank(a.voice) - voiceUrgencyRank(b.voice);
      return rankDiff !== 0 ? rankDiff : a.index - b.index;
    })
    .map((entry) => entry.voice);
}

/**
 * K8-4 总谱重做的 Lit ReactiveController：驱动 metre.board.snapshot /
 * pendingCount / externalVoices 的拉取与刷新，投影出一套纯只读视图状态。
 */
export class BoardController implements ReactiveController {
  private readonly host: ReactiveControllerHost;
  private readonly board: MetreBoardPort;
  private scope: MetreBoardScope | undefined;
  private connected = false;
  private readonly refreshIntervalMs: number;
  private readonly scheduler: BoardControllerSchedulerPort;
  private readonly now: () => number;

  private state: BoardControllerState = INITIAL_STATE;
  private requestSeq = 0;
  private refreshing = false;
  private eventPending = false;
  private refreshTimer: unknown = null;
  private disposed = false;

  constructor(host: ReactiveControllerHost, ports: BoardControllerPorts) {
    this.host = host;
    this.board = ports.board;
    this.scope = ports.scope;
    if (this.scope?.threadIds?.length === 0) {
      this.state = { ...INITIAL_STATE, status: "ready" };
    }
    this.refreshIntervalMs = ports.refreshIntervalMs ?? DEFAULT_REFRESH_INTERVAL_MS;
    this.scheduler = ports.scheduler ?? DEFAULT_SCHEDULER;
    this.now = ports.now ?? (() => Date.now());
    host.addController(this);
  }

  getScope(): MetreBoardScope | undefined {
    return this.scope;
  }

  getState(): BoardControllerState {
    return this.state;
  }

  // --- Lit ReactiveController lifecycle --------------------------------------

  hostConnected(): void {
    this.connected = true;
    this.disposed = false;
    void this.refresh();
    this.refreshTimer = this.scheduler.setInterval(() => {
      void this.refresh();
    }, this.refreshIntervalMs);
  }

  hostDisconnected(): void {
    this.connected = false;
    this.disposed = true;
    this.eventPending = false;
    this.refreshing = false;
    if (this.refreshTimer !== null) {
      this.scheduler.clearInterval(this.refreshTimer);
      this.refreshTimer = null;
    }
  }

  // --- Host-driven refresh triggers -------------------------------------------

  /** Call when the host's thread.event stream signals something changed on the board. */
  notifyThreadEvent(): void {
    // The transport shares identical in-flight reads. The event may be newer
    // than that snapshot, so collapse the burst into one read after it settles.
    if (this.disposed || this.eventPending) {
      return;
    }
    this.eventPending = true;
    if (!this.refreshing) {
      // Batch events delivered in the same turn before starting the RPC.
      queueMicrotask(() => this.flushEvents());
    }
  }

  private flushEvents(): void {
    if (this.eventPending && !this.refreshing) {
      this.eventPending = false;
      void this.refresh();
    }
  }

  /** Drop data and in-flight ownership before loading a different workspace. */
  setScope(scope?: MetreBoardScope): void {
    const next =
      scope && (scope.parentThreadId || scope.threadIds !== undefined) ? scope : { threadIds: [] };
    const previous = this.scope;
    if (
      previous?.parentThreadId === next.parentThreadId &&
      previous?.now === next.now &&
      previous?.threadIds?.length === next.threadIds?.length &&
      (previous?.threadIds?.every((id, i) => id === next.threadIds?.[i]) ?? true)
    ) {
      return;
    }

    this.scope = next;
    this.requestSeq += 1;
    this.refreshing = false;
    this.eventPending = false;
    this.board.invalidate?.();
    this.updateState({
      status: next.threadIds?.length === 0 ? "ready" : "loading",
      snapshot: null,
      messageZh: null,
      lastUpdatedAt: null,
    });
    if (this.connected) {
      void this.refresh();
    }
  }

  /** Forces an immediate re-fetch, bypassing the interval timer (e.g. a manual refresh button). */
  refreshNow(): Promise<void> {
    return this.refresh();
  }

  // --- Filters (pure derived view, no refetch) ---------------------------------

  setOnlyPending(onlyPending: boolean): void {
    this.updateState({ onlyPending });
  }

  setExternalOnly(externalOnly: boolean): void {
    this.updateState({ externalOnly });
  }

  /** Voices after applying the current onlyPending/externalOnly filters, sorted by urgency. */
  getFilteredVoices(): readonly MetreBoardVoiceView[] {
    const snapshot = this.state.snapshot;
    if (!snapshot) {
      return [];
    }
    let voices = snapshot.voices;
    if (this.state.externalOnly) {
      voices = voices.filter((voice) => voice.external);
    }
    if (this.state.onlyPending) {
      const pendingThreadIds = new Set(snapshot.pending.map((item) => item.threadId));
      voices = voices.filter((voice) => pendingThreadIds.has(voice.threadId));
    }
    return sortVoicesByUrgency(voices);
  }

  /** Total still-waiting-on-user count, straight from the snapshot's pending list length. */
  getTotalPendingCount(): number {
    return this.state.snapshot?.pending.length ?? 0;
  }

  // --- Internal ----------------------------------------------------------------

  private updateState(patch: Partial<BoardControllerState>): void {
    this.state = { ...this.state, ...patch };
    this.host.requestUpdate();
  }

  private async refresh(): Promise<void> {
    if (this.disposed || this.scope?.threadIds?.length === 0) {
      return;
    }
    const seq = ++this.requestSeq;
    this.refreshing = true;
    try {
      const result = await this.board.fetchSnapshot(this.scope);
      if (!this.disposed && seq === this.requestSeq) {
        this.applyResult(result);
      }
    } finally {
      if (seq === this.requestSeq) {
        this.refreshing = false;
        this.flushEvents();
      }
    }
  }

  private applyResult(result: MetreBoardResult<MetreBoardSnapshotView>): void {
    if (result.ok) {
      this.updateState({
        status: "ready",
        messageZh: null,
        snapshot: result.data,
        lastUpdatedAt: result.fetchedAt,
      });
      return;
    }

    switch (result.reason) {
      case "locked": {
        // Metre 锁定清敏感：清空总谱数据，只留锁定提示，不保留断线前内容。
        this.updateState({
          status: "locked",
          messageZh: LOCKED_MESSAGE_ZH,
          snapshot: null,
          lastUpdatedAt: null,
        });
        return;
      }
      case "unsupported": {
        this.updateState({
          status: "unsupported",
          messageZh: UNSUPPORTED_MESSAGE_ZH,
          snapshot: null,
          lastUpdatedAt: null,
        });
        return;
      }
      default: {
        // A failed poll cannot establish that the gateway has unlocked.
        if (this.state.status === "locked") {
          return;
        }
        if (this.state.snapshot) {
          // 断连保旧：已有一份快照时，失败降级为 stale 而不是清空。
          this.updateState({ status: "stale", messageZh: STALE_MESSAGE_ZH });
        } else {
          this.updateState({ status: "error", messageZh: result.messageZh, snapshot: null, lastUpdatedAt: null });
        }
      }
    }
  }
}
