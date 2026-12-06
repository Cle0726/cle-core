// K8-3：顶层不可变视图模型 —— 把 metre-app.ts 壳层与各自独立维护状态的
// controller/store（连接、锁屏、会话树、主时间线、底栏队列、五个右侧副栏、
// 审批队列、Toast、置顶栏）汇总投影成一个单一、可测的 `MetreAppViewModel`。
//
// 本模块只负责“汇总 + 锁屏/离线派生规则”，不重新实现任何子状态自己的业务逻辑：
// 各板块全部复用已有的纯函数（`buildSessionTree`/`filterSessionTree`、
// `buildScoreView`、`buildDiffFileTree`/`summarizeDiffFiles`、
// `buildApprovalQueue`、`redactPinBarForLock`/`redactToastQueueForLock`、
// `visibleQueueItems`）。没有 DOM、没有网关访问、没有第三方品牌词。
//
// 调度派单边界：本轮严格限定仅新增本文件与其测试，不接入 `metre-app.ts`
// （留给后续合龙 PR，避免与同期在审的 shell 接线 PR 冲突）。

import type { QuoteReplyState } from "../components/assist/quote-reply-store.js";
import type { SideAskState } from "../components/assist/side-ask-store.js";
import {
  buildApprovalQueue,
  type ApprovalQueue,
} from "../components/approval/approval-queue-store.js";
import type { MetreLockStatus } from "../components/approval/metre-lock-controller.js";
import type { DiffFile } from "../components/diff/diff-parser.js";
import {
  buildDiffFileTree,
  summarizeDiffFiles,
  type DiffFilesSummary,
  type DiffTreeNode,
} from "../components/diff/diff-tree-store.js";
import type { MemoryEditState, MemoryItem } from "../components/memory-editor/memory-editor-state.js";
import { buildScoreView, type ScoreView } from "../components/panes/score-store.js";
import type { SplitLayout } from "../components/panes/pane-split-store.js";
import { redactPinBarForLock, type PinBarState } from "../components/pin-bar/pin-bar-store.js";
import type { HomeStageModel } from "../components/shell/metre-home-stage-logic.js";
import type { RecapBarModel } from "../components/shell/metre-recap-bar-logic.js";
import { redactToastQueueForLock, type ToastQueueState } from "../components/toast/toast-queue-store.js";
import type { WorkbenchTabsState } from "../components/workbench/workbench-tabs-store.js";
import type { GatewayConnectionState } from "../transport/gateway-client.js";
import type { PendingRequestRecord, SessionRow, ThreadEventEnvelope } from "../transport/rpc-types.js";
import { visibleQueueItems, type ComposerQueueItem } from "./composer-queue-store.js";
import {
  buildSessionTree,
  filterSessionTree,
  type SessionFilter,
  type SessionTreeNode,
} from "./session-tree-store.js";
import type { ThreadTurnItem } from "./thread-store.js";

/**
 * Everything the aggregator needs, already owned and maintained by each
 * independent controller/store -- this module never re-derives a section
 * from more-raw inputs than that section's own builder already accepts
 * (e.g. `scoreEvents` is exactly what `buildScoreView` itself takes; this
 * file does not invent a second way to gather those events).
 */
export interface AppViewModelInput {
  /** Matches `MetreAppModel.connection` as wired in `metre-app.ts`. */
  readonly connection: GatewayConnectionState;
  /**
   * `null` while the lock status hasn't loaded yet; treated as unlocked,
   * matching `metre-lock-gate.ts`'s own `status?.locked !== true` check.
   */
  readonly lockStatus: MetreLockStatus | null;

  readonly sessions: readonly SessionRow[];
  readonly sessionFilter: SessionFilter;
  readonly selectedKey: string | null;

  /**
   * Already synced/projected by the caller's `MetreThreadBridge` for the
   * selected thread -- this module does not re-derive it from raw envelopes.
   */
  readonly timelineItems: readonly ThreadTurnItem[];
  readonly pinBar: PinBarState;

  /** Empty-state stage shown in place of the timeline when `selectedKey` is null. */
  readonly homeStage: HomeStageModel | null;
  readonly recapBar: RecapBarModel | null;

  /** All composer queue items across sessions; narrowed to the selected session via `visibleQueueItems`. */
  readonly composerQueueItems: readonly ComposerQueueItem[];
  readonly quotedReply: QuoteReplyState;

  /**
   * 总谱: exactly `buildScoreView`'s own `(sessions, events, pendingRecords)`
   * inputs -- `pendingRecords` is `ownPendingRecords` + `descendantPendingRecords`
   * below, merged once rather than threaded through twice.
   */
  readonly scoreEvents: readonly ThreadEventEnvelope[];

  readonly diffFiles: readonly DiffFile[];
  readonly workbench: WorkbenchTabsState;
  readonly sideAsk: SideAskState;
  readonly memoryItems: readonly MemoryItem[];
  readonly memoryEdit: MemoryEditState;
  readonly sidePanelLayout: SplitLayout;

  readonly ownPendingRecords: readonly PendingRequestRecord[];
  readonly descendantPendingRecords: readonly PendingRequestRecord[];

  readonly toastQueue: ToastQueueState;
}

export interface MetreAppViewModel {
  readonly connection: GatewayConnectionState;
  /**
   * True whenever `connection !== "connected"` -- mirrors `metre-app.ts`'s
   * own live check (`this.model.connection === "connected"`), not
   * `connection-state.ts`'s `writeGuard`, which is typed over a different,
   * currently-unwired `ConnectionStatus` enum.
   */
  readonly writeDisabled: boolean;

  readonly locked: boolean;
  readonly lockStatus: MetreLockStatus | null;

  readonly sidebar: {
    readonly tree: readonly SessionTreeNode[];
    readonly filter: SessionFilter;
    readonly selectedKey: string | null;
  };

  readonly session: {
    readonly selectedKey: string | null;
    readonly hasSelection: boolean;
    /** `[]` whenever `locked` -- see `redactTimelineForLock`. */
    readonly timeline: readonly ThreadTurnItem[];
    /** Preview-masked whenever `locked` -- see `redactPinBarForLock`. */
    readonly pinBar: PinBarState;
    readonly homeStage: HomeStageModel | null;
    readonly recapBar: RecapBarModel | null;
  };

  readonly composer: {
    readonly queue: readonly ComposerQueueItem[];
    readonly quotedReply: QuoteReplyState;
  };

  readonly sidePanel: {
    readonly score: ScoreView;
    readonly diff: {
      readonly tree: readonly DiffTreeNode[];
      readonly summary: DiffFilesSummary;
    };
    readonly workbench: WorkbenchTabsState;
    readonly sideAsk: SideAskState;
    readonly memory: {
      readonly items: readonly MemoryItem[];
      readonly edit: MemoryEditState;
    };
    readonly layout: SplitLayout;
  };

  readonly approval: ApprovalQueue;
  /** Redacted whenever `locked` -- see `redactToastQueueForLock`. */
  readonly toast: ToastQueueState;
}

/**
 * Mirrors `metre-app.ts`'s own live-wiring check rather than reusing
 * `connection-state.ts`'s `writeGuard` (typed over the different,
 * currently-unwired `ConnectionStatus` enum). Any state short of fully
 * `"connected"` -- `"disconnected"`, `"connecting"`, or `"reconnecting"` --
 * disables writes.
 */
export function computeWriteDisabled(connection: GatewayConnectionState): boolean {
  return connection !== "connected";
}

/**
 * 锁屏态下的主时间线投影。`redactPinBarForLock`/`redactToastQueueForLock`
 * 保留条目结构、只打码预览文本；时间线做不到同样的事 -- `ThreadTurnItem`
 * 是三种形状很杂的联合类型，`EventTurnItem.envelope.payload` 可能直接携带
 * 会话原文，没有安全的通用字段级打码方式 -- 所以锁屏时整屏清空，不做半遮罩，
 * 对齐 `metre-lock-gate.ts` 本身“整像素幕布”的设计意图。
 */
export function redactTimelineForLock(
  items: readonly ThreadTurnItem[],
  locked: boolean,
): readonly ThreadTurnItem[] {
  if (!locked || items.length === 0) {
    return items;
  }
  return [];
}

/**
 * Builds the full top-level view model from already-owned sub-state. Pure
 * projection: no I/O, no mutation of any input, safe to call on every
 * render/update tick.
 */
export function buildAppViewModel(input: AppViewModelInput): MetreAppViewModel {
  const locked = input.lockStatus?.locked === true;
  const writeDisabled = computeWriteDisabled(input.connection);
  const allPendingRecords = [...input.ownPendingRecords, ...input.descendantPendingRecords];

  return {
    connection: input.connection,
    writeDisabled,
    locked,
    lockStatus: input.lockStatus,
    sidebar: {
      tree: filterSessionTree(buildSessionTree(input.sessions), input.sessionFilter),
      filter: input.sessionFilter,
      selectedKey: input.selectedKey,
    },
    session: {
      selectedKey: input.selectedKey,
      hasSelection: input.selectedKey !== null,
      timeline: redactTimelineForLock(input.timelineItems, locked),
      pinBar: redactPinBarForLock(input.pinBar, locked),
      homeStage: input.homeStage,
      recapBar: input.recapBar,
    },
    composer: {
      queue: visibleQueueItems(input.composerQueueItems, input.selectedKey),
      quotedReply: input.quotedReply,
    },
    sidePanel: {
      score: buildScoreView(input.sessions, input.scoreEvents, allPendingRecords),
      diff: {
        tree: buildDiffFileTree(input.diffFiles),
        summary: summarizeDiffFiles(input.diffFiles),
      },
      workbench: input.workbench,
      sideAsk: input.sideAsk,
      memory: {
        items: input.memoryItems,
        edit: input.memoryEdit,
      },
      layout: input.sidePanelLayout,
    },
    approval: buildApprovalQueue(input.ownPendingRecords, input.descendantPendingRecords),
    toast: locked ? redactToastQueueForLock(input.toastQueue) : input.toastQueue,
  };
}
