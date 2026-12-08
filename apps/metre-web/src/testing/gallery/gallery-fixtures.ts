// Pure fixture data for the component gallery (`?gallery=1`), dispatched
// 2026-12-07 02:0x: a standalone test page that renders every named K8-3
// shell component once, with deterministic fake data, so a PR that touches
// one component's markup/styles shows up in a screenshot without needing a
// full end-to-end scenario wiring.
//
// Pure TS module: no DOM, no gateway access, no `window`/`location`/
// `document` reads, no `Date.now()`/`Math.random()` -- every timestamp
// derives from `../frozen-clock.ts`'s `FROZEN_TIME_MS`, same discipline as
// `../scenarios.ts`. Reuses `../scenarios.ts` content where a named
// component's own scenario fixture already carries matching data (timeline,
// approval queue, ask-user, engine menu, lock curtain) instead of
// duplicating fresh copy; everything else (sidebar, topbar, composer,
// ensemble, command palette, settings) is a minimal literal built directly
// against that component's own public model type.
//
// Deliberately does not import `../../components/metre-app.ts`: that file
// imports `./scenario-app-model.ts`/`./scenarios.ts` (testing/ -> components/
// already exists one-way), so importing it back from here would make the
// dependency circular. The one bit of shared logic this module would
// otherwise reuse from it (`toThreadTurnItem`'s AppTurnItem -> ThreadTurnItem
// kind mapping) is five lines and is reimplemented locally below instead.

import { FROZEN_TIME_MS, frozenTimeOffsetMs } from "../frozen-clock.js";
import { getScenario } from "../scenarios.js";
import { loadScenarioFixture } from "../scenario-loader.js";
import { buildScenarioAppSnapshot, type AppTurnItem } from "../scenario-app-model.js";
import type { ThreadTurnItem } from "../../state/thread-store.js";
import { buildSessionTree, type SessionTreeNode } from "../../state/session-tree-store.js";
import type { SidebarSessionMeta } from "../../components/sidebar/index.js";
import type { SessionRow } from "../../transport/rpc-types.js";
import type { HomeStageModel } from "../../components/shell/metre-home-stage.js";
import type { EnsembleBoardModel } from "../../components/ensemble/metre-ensemble-board.js";
import type {
  ApprovalQueue,
  ApprovalQueueItem,
} from "../../components/approval/approval-queue-store.js";
import type { MetreCommandPaletteCandidate } from "../../components/search/metre-command-palette.js";
import {
  createEngineMenuState,
  selectEngine,
  type EngineMenuState,
} from "../../components/engine-menu/engine-menu-state.js";
import type { MetreSettingsState } from "../../components/settings/settings-store.js";
import type { MetreLockStatus } from "../../components/approval/metre-lock-controller.js";

/** The two themes the gallery can render in one full-page load at a time. */
export type GalleryTheme = "day" | "night";

export interface GalleryQuerySuccess {
  readonly show: true;
  readonly theme: GalleryTheme;
  /** `?only=<data-gallery-section value>` -- isolates a single named section
   * (every other section stays mounted but `hidden`, never removed, so the
   * capture harness can still reuse one page load/fixture build). `null`
   * when absent, meaning every section renders normally. Exists because
   * `metre-approval-modal`/`metre-command-palette`/`metre-lock-gate` are each
   * fixed-position, full-viewport overlays (native `<dialog>` and
   * `position: fixed` backdrops) that stack on top of each other and of
   * every other section when all eleven mount at once -- a single
   * full-page screenshot cannot show any one of those three on its own. */
  readonly only: string | null;
}

export interface GalleryQueryAbsent {
  readonly show: false;
}

export type GalleryQueryResult = GalleryQuerySuccess | GalleryQueryAbsent;

/**
 * Parses the gallery's own two query params out of a URL query string (with
 * or without a leading `?`). `gallery=1` (exactly) turns the page on; any
 * other value (including absent) leaves it off, mirroring
 * `parseScenarioQuery`'s "never throws, absent/unrecognized falls through
 * safely" contract. `theme` defaults to `day` unless exactly `night`.
 */
export function parseGalleryQuery(search: string): GalleryQueryResult {
  const params = new URLSearchParams(search);
  if (params.get("gallery") !== "1") {
    return { show: false };
  }
  const theme: GalleryTheme = params.get("theme") === "night" ? "night" : "day";
  const only = params.get("only");
  return { show: true, theme, only: only && only.length > 0 ? only : null };
}

/** Local copy of `metre-app.ts`'s `toThreadTurnItem` kind mapping -- see file header for why this is not imported. */
const TURN_KIND_MAP: Readonly<Record<AppTurnItem["kind"], string>> = Object.freeze({
  message: "assistant_message",
  "user-message": "user_message",
  thinking: "agent_thinking",
  "tool-call": "tool_call",
  "command-output": "command_output.delta",
  "session-divider": "session_replaced",
});

function toGalleryTurnItem(item: AppTurnItem): ThreadTurnItem {
  if (item.kind === "session-divider") {
    return {
      type: "session_replaced",
      id: item.id,
      sequence: 1,
      threadId: "gallery-timeline",
      label: "切换记录",
      text: item.summaryZh,
      reason: "new_session",
      previousSessionKey: null,
      newSessionKey: null,
    };
  }
  return {
    type: "event",
    id: item.id,
    sequence: 1,
    threadId: "gallery-timeline",
    kind: TURN_KIND_MAP[item.kind],
    envelope: {
      sequence: 1,
      threadId: "gallery-timeline",
      kind: TURN_KIND_MAP[item.kind],
      at: item.atMs,
      payload: item.summaryZh,
    },
  };
}

function buildSidebarRows(): readonly SessionRow[] {
  return [
    { key: "gallery-s1", label: "总谱评审", updatedAt: FROZEN_TIME_MS, hasActiveRun: true },
    { key: "gallery-s2", label: "发布前检查", updatedAt: frozenTimeOffsetMs(-12) },
    {
      key: "gallery-s3",
      label: "子会话：补截图",
      parentSessionKey: "gallery-s2",
      updatedAt: frozenTimeOffsetMs(-10),
    },
    { key: "gallery-s4", label: "置顶：周报草稿", updatedAt: frozenTimeOffsetMs(-20) },
    { key: "gallery-s5", label: "已归档：旧版迁移", updatedAt: frozenTimeOffsetMs(-40) },
  ];
}

export interface SidebarFixture {
  readonly roots: readonly SessionTreeNode[];
  readonly selectedKey: string;
  /** One pinned and one archived row: only the archived row shows the delete button. */
  readonly metaByKey: ReadonlyMap<string, SidebarSessionMeta>;
}

export interface TopbarFixture {
  readonly sessionLabel: string;
  readonly runningCount: number;
  readonly activePaneMode: "score" | "diff" | "workbench";
  readonly locked: boolean;
  readonly sidebarExpanded: boolean;
}

export interface ComposerFixture {
  readonly value: string;
  readonly streaming: boolean;
  readonly disabled: boolean;
}

export interface GalleryFixtures {
  readonly sidebar: SidebarFixture;
  readonly topbar: TopbarFixture;
  readonly timelineItems: readonly ThreadTurnItem[];
  readonly composer: ComposerFixture;
  readonly homeStage: HomeStageModel;
  readonly ensembleBoard: EnsembleBoardModel;
  readonly approvalQueue: ApprovalQueue;
  readonly commandPaletteCandidates: readonly MetreCommandPaletteCandidate[];
  readonly engineMenuState: EngineMenuState;
  readonly askCard: { readonly question: string; readonly options: readonly string[] };
  readonly settings: MetreSettingsState;
  readonly lockStatus: MetreLockStatus;
}

/**
 * Builds every component section's fixture data fresh. Pure function of no
 * arguments -- every value is deterministic and derived either from
 * `../scenarios.ts`'s own fixture table (via `getScenario`) or a minimal
 * literal matching that component's public model type, so two calls are
 * always deep-equal.
 */
export function buildGalleryFixtures(): GalleryFixtures {
  const timelineSnapshot = buildScenarioAppSnapshot(loadScenarioFixture("mw-timeline-stream"));
  const approvalContent = getScenario("mw-approval-queue").content as {
    mainCard: { titleZh: string; bodyZh: string };
    queuedCards: ReadonlyArray<{ id: string; titleZh: string }>;
    childSessionBadge: { labelZh: string };
  };
  const askContent = getScenario("mw-ask-user").content as {
    singleChoice: { questionZh: string; optionsZh: readonly string[] };
  };
  const engineContent = getScenario("mw-engine-menu-esc").content as {
    menuOpen: { itemsZh: readonly string[] };
  };

  const roots = buildSessionTree(buildSidebarRows());

  const primary: ApprovalQueueItem = {
    id: "gallery-approval-primary",
    threadId: "gallery-s1",
    source: "exec_approval",
    state: "pending",
    createdAt: FROZEN_TIME_MS,
    payload: approvalContent.mainCard.bodyZh,
    isDescendant: true,
    childTitle: approvalContent.childSessionBadge.labelZh,
  };
  const queued: ApprovalQueueItem[] = approvalContent.queuedCards.map((card, index) => ({
    id: card.id,
    threadId: "gallery-s1",
    source: "exec_approval" as const,
    state: "pending" as const,
    createdAt: frozenTimeOffsetMs(index + 1),
    payload: card.titleZh,
    isDescendant: false,
  }));

  const engineDescriptors = engineContent.menuOpen.itemsZh.map((label, index) => ({
    id: `engine-${index}`,
    label,
    kind: "built-in" as const,
    available: index !== 1,
    models: [
      { id: `${label}-model-a`, label: `${label} · 模型 A` },
      { id: `${label}-model-b`, label: `${label} · 模型 B` },
    ],
  }));
  const engineMenuState = selectEngine(createEngineMenuState(engineDescriptors), "engine-0");

  return {
    sidebar: {
      roots,
      selectedKey: "gallery-s1",
      metaByKey: new Map<string, SidebarSessionMeta>([
        ["gallery-s4", { pinned: true }],
        ["gallery-s5", { archived: true }],
      ]),
    },
    topbar: {
      sessionLabel: "总谱评审",
      runningCount: 2,
      activePaneMode: "score",
      locked: false,
      sidebarExpanded: true,
    },
    timelineItems: timelineSnapshot.turnItems.map(toGalleryTurnItem),
    composer: { value: "检查一下这段落的配器平衡", streaming: false, disabled: false },
    homeStage: {
      catStatus: "idle",
      guideText: "选择左侧的会话开始阅读，或等待新会话出现。",
    },
    ensembleBoard: {
      voices: [
        {
          threadId: "gallery-s1",
          parentThreadId: null,
          title: "总谱评审",
          external: false,
          provider: null,
          mark: "run",
          endedAt: null,
        },
        {
          threadId: "gallery-s2",
          parentThreadId: null,
          title: "发布前检查",
          external: false,
          provider: null,
          mark: "wait",
          endedAt: null,
        },
        {
          threadId: "gallery-s3",
          parentThreadId: "gallery-s2",
          title: "子会话：补截图",
          external: false,
          provider: null,
          mark: "done",
          endedAt: frozenTimeOffsetMs(-2),
        },
        {
          threadId: "gallery-s4",
          parentThreadId: null,
          title: "外部引擎：代码评审",
          external: true,
          provider: "engine-a",
          mark: "fail",
          endedAt: frozenTimeOffsetMs(-30),
        },
        {
          threadId: "gallery-s5",
          parentThreadId: null,
          title: "安静的旧会话",
          external: false,
          provider: null,
          mark: "done",
          endedAt: null,
        },
      ],
      pendingCount: 2,
      loading: false,
      stale: false,
    },
    approvalQueue: { primary, queued },
    commandPaletteCandidates: [
      { id: "gallery-s1", kind: "session", label: "总谱评审" },
      { id: "gallery-s2", kind: "session", label: "发布前检查" },
      { id: "gallery-s3", kind: "session", label: "子会话：补截图" },
      { id: "action-shortcuts-help", kind: "action", label: "快捷键一览", shortcutKeys: ["Ctrl", "/"] },
      { id: "action-settings", kind: "action", label: "偏好设置" },
      { id: "action-export", kind: "action", label: "导出当前会话" },
    ],
    engineMenuState,
    askCard: {
      question: askContent.singleChoice.questionZh,
      options: askContent.singleChoice.optionsZh,
    },
    settings: {
      sendKey: "modifier-enter",
      highContrast: false,
      reducedMotion: false,
      newMetreWebEnabled: true,
    },
    lockStatus: {
      locked: true,
      required: true,
      unlocked: false,
      lockedUntil: FROZEN_TIME_MS + 30_000,
      configured: true,
    },
  };
}
