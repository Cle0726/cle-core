// Deterministic fixture data for the 12 core acceptance scenarios in
// K8-3-FRONTEND-DESIGN.md §5.3 (`mw-home-recap` ~ `mw-lock-curtain`).
//
// Pure TS data module: no DOM, no gateway access, no wall-clock reads (all
// timestamps derive from `FROZEN_TIME_MS`/`frozenTimeOffsetMs` in
// `./frozen-clock.ts`), and zero third-party brand words anywhere in the
// fixture text (enforced by `scenarios.test.ts`). `getScenario` always
// returns a fresh deep copy so a consumer can freely mutate its result
// without corrupting the shared fixture table.

import { FROZEN_TIME_MS, frozenTimeOffsetMs } from "./frozen-clock.js";

/** The three viewport widths named in §5.2's matrix. */
export interface ScenarioViewport {
  readonly width: number;
  readonly height: number;
  readonly label: string;
}

export const VIEWPORT_WIDE: ScenarioViewport = { width: 1440, height: 900, label: "1440x900" };
export const VIEWPORT_COMPACT: ScenarioViewport = { width: 1024, height: 700, label: "1024x700" };
export const VIEWPORT_NARROW: ScenarioViewport = { width: 820, height: 1180, label: "820x1180" };

export type ScenarioTheme = "day" | "night";
export const SCENARIO_THEMES: readonly ScenarioTheme[] = ["day", "night"];

/** Scenario ids, in the exact order §5.3's table lists them (1–12). */
export const SCENARIO_IDS = [
  "mw-home-recap",
  "mw-timeline-stream",
  "mw-tempo-chip",
  "mw-engine-menu-esc",
  "mw-approval-queue",
  "mw-ask-user",
  "mw-split-board",
  "mw-ensemble-all",
  "mw-side-by-side",
  "mw-diff-panel",
  "mw-offline-recover",
  "mw-lock-curtain",
] as const;

export type ScenarioId = (typeof SCENARIO_IDS)[number];

/** Scenario ids that §5.3 marks with `*` — additionally captured at 820x1180. */
const NARROW_VIEWPORT_SCENARIOS: ReadonlySet<ScenarioId> = new Set<ScenarioId>([
  "mw-engine-menu-esc",
  "mw-split-board",
  "mw-ensemble-all",
]);

function viewportsFor(id: ScenarioId): readonly ScenarioViewport[] {
  return NARROW_VIEWPORT_SCENARIOS.has(id)
    ? [VIEWPORT_WIDE, VIEWPORT_COMPACT, VIEWPORT_NARROW]
    : [VIEWPORT_WIDE, VIEWPORT_COMPACT];
}

export interface ScenarioFixture<TContent = Readonly<Record<string, unknown>>> {
  readonly id: ScenarioId;
  readonly titleZh: string;
  readonly coverageZh: string;
  readonly viewports: readonly ScenarioViewport[];
  readonly themes: readonly ScenarioTheme[];
  readonly content: TContent;
}

const SCENARIO_TABLE: Readonly<Record<ScenarioId, ScenarioFixture>> = {
  "mw-home-recap": {
    id: "mw-home-recap",
    titleZh: "空态首页与月回顾顶栏",
    coverageZh:
      "空态首页 + 像素化标志 + 52px 月回顾顶栏（折叠/展开两态）+ 底部舞台；断言舞台净高 ≥ 180px、回顾卡遮挡舞台 = 0px。",
    viewports: viewportsFor("mw-home-recap"),
    themes: SCENARIO_THEMES,
    content: {
      emptyStateHint: "还没有对话，输入一句话开始",
      recapBar: {
        collapsed: { heightPx: 52, label: "本月回顾" },
        expanded: { heightPx: 52, label: "本月回顾：12 条会话、128 次工具调用", days: 30 },
      },
      stageTitle: "舞台",
      stageMinHeightPx: 180,
      recapOverlapPx: 0,
    },
  },
  "mw-timeline-stream": {
    id: "mw-timeline-stream",
    titleZh: "长对话流式时间轴",
    coverageZh:
      "长对话 + 思考块 + 工具调用 + 命令输出 + 会话切换分隔条 + 上滚悬浮「回到底部」胶囊。",
    viewports: viewportsFor("mw-timeline-stream"),
    themes: SCENARIO_THEMES,
    content: {
      messages: [
        { id: "m1", role: "user", text: "帮我整理一下这周的进度", atMs: FROZEN_TIME_MS },
        { id: "m2", role: "assistant", text: "好的，我先查一下记录", atMs: frozenTimeOffsetMs(1) },
      ],
      thinkingBlock: { id: "think-1", summaryZh: "正在比对两份清单的差异", atMs: frozenTimeOffsetMs(1) },
      toolCall: { id: "tool-1", nameZh: "读取文件", argsSummaryZh: "读取 backlog.md", atMs: frozenTimeOffsetMs(2) },
      commandOutput: {
        id: "cmd-1",
        commandZh: "运行单测",
        outputLines: ["23 通过，0 失败", "耗时 1.5 秒"],
        atMs: frozenTimeOffsetMs(3),
      },
      sessionReplacedDivider: {
        fromSessionLabelZh: "旧会话",
        toSessionLabelZh: "新会话",
        atMs: frozenTimeOffsetMs(4),
      },
      scrollBackBubble: { labelZh: "回到底部" },
    },
  },
  "mw-tempo-chip": {
    id: "mw-tempo-chip",
    titleZh: "底栏节奏胶囊三态",
    coverageZh:
      "底栏「行进 ⌄」静息/悬停/展开三态 + 思考档位弹层；断言箭头左缘 > 文本右缘、零裁切。",
    viewports: viewportsFor("mw-tempo-chip"),
    themes: SCENARIO_THEMES,
    content: {
      states: {
        quiet: { labelZh: "行进 ⌄" },
        hover: { labelZh: "行进 ⌄", highlighted: true },
        expanded: { labelZh: "行进 ⌄", detailZh: "当前节奏：中等" },
      },
      popover: { anchorLabelZh: "行进", thinkingSlotLabelZh: "思考档位" },
      arrowLeftEdgeGreaterThanTextRightEdge: true,
      clipPx: 0,
    },
  },
  "mw-engine-menu-esc": {
    id: "mw-engine-menu-esc",
    titleZh: "引擎菜单开关与 Esc 焦点契约",
    coverageZh:
      "引擎菜单打开态 vs 按 Esc 关闭态；断言菜单消失、焦点回芯片且重画 4.6s 后焦点仍在芯片、不触发抽屉/总谱。",
    viewports: viewportsFor("mw-engine-menu-esc"),
    themes: SCENARIO_THEMES,
    content: {
      menuOpen: { itemsZh: ["引擎一", "引擎二", "引擎三"] },
      menuClosed: { focusReturnsToLabelZh: "引擎选择芯片" },
      rewarmDelayMs: 4600,
      opensDrawer: false,
      opensGlobalMenu: false,
    },
  },
  "mw-approval-queue": {
    id: "mw-approval-queue",
    titleZh: "审批队列与权限托盘",
    coverageZh:
      "审批 Modal（含主卡 + 多条排队 + 子会话上浮标识）+ 底栏权限托盘；断言整像素居中、按钮无换行、与托盘零重叠。",
    viewports: viewportsFor("mw-approval-queue"),
    themes: SCENARIO_THEMES,
    content: {
      mainCard: { titleZh: "是否允许运行这步？", bodyZh: "读取配置文件" },
      queuedCards: [
        { id: "q1", titleZh: "写入日志文件" },
        { id: "q2", titleZh: "删除临时文件" },
      ],
      childSessionBadge: { labelZh: "子会话审批中" },
      permissionTray: { labelZh: "权限：读写" },
      pixelPerfectCenter: true,
      buttonOverlapPx: 0,
    },
  },
  "mw-ask-user": {
    id: "mw-ask-user",
    titleZh: "向用户提问三态",
    coverageZh: "ask_user 单选/多选 + 自填框 + 「稍后再答/跳过」状态。",
    viewports: viewportsFor("mw-ask-user"),
    themes: SCENARIO_THEMES,
    content: {
      singleChoice: { questionZh: "选择一种语言", optionsZh: ["中文", "英文"] },
      multiChoice: { questionZh: "选择需要的模块", optionsZh: ["日志", "配置", "测试"] },
      freeTextPlaceholderZh: "输入自定义回答",
      deferredState: { answerLaterLabelZh: "稍后再答", skipLabelZh: "跳过" },
    },
  },
  "mw-split-board": {
    id: "mw-split-board",
    titleZh: "主对话与总谱并排",
    coverageZh:
      "主对话 + 右侧总谱（1440 停靠 / 820 浮层）；断言 820 浮层下导航切换按钮命中且可点开，且总谱零示意假图。",
    viewports: viewportsFor("mw-split-board"),
    themes: SCENARIO_THEMES,
    content: {
      mainDialogTitleZh: "主对话",
      summaryPanel: { dockedLabelZh: "总谱（停靠）", floatingLabelZh: "总谱（浮层）" },
      navToggleLabelZh: "展开总谱",
      navToggleHittable: true,
      summaryUsesRealData: true,
      summaryUsesPlaceholderImage: false,
      // Real multi-session sidebar data (parent + child) for the complete-shell
      // render: <metre-sidebar-panel> needs more than one row to exercise its
      // tree indentation, and the composer needs a non-empty draft to prove
      // the dock isn't an empty placeholder.
      sidebarSessions: [
        { key: "split-s1", labelZh: "主对话", updatedAtOffset: 0, hasActiveRun: true },
        { key: "split-s2", labelZh: "发布前检查", updatedAtOffset: -12 },
        { key: "split-s3", labelZh: "子会话：补截图", parentSessionKey: "split-s2", updatedAtOffset: -10 },
      ],
      composerDraftZh: "再帮我确认一下总谱里的声部标注",
      composerEngine: {
        engineId: "metre",
        engineLabel: "Metre",
        modelId: "gemini-3.6-flash",
        modelLabel: "gemini-3.6-flash",
      },
      composerUsageRatio: 0.13,
    },
  },
  "mw-ensemble-all": {
    id: "mw-ensemble-all",
    titleZh: "全部会话看板",
    coverageZh:
      "独立「全部会话」看板（含展开真实超 12 行与行内用量详情）；断言多列水平对齐不抖。",
    viewports: viewportsFor("mw-ensemble-all"),
    themes: SCENARIO_THEMES,
    content: {
      columnsZh: ["会话", "状态", "用量"],
      // Deliberately > 12 rows: §5.3 requires this scenario's board to
      // render a real expanded list past the 12-row fold, not a truncated
      // placeholder.
      rows: Array.from({ length: 16 }, (_, index) => ({
        id: `session-${index + 1}`,
        sessionLabelZh: `会话 ${index + 1}`,
        statusZh: index % 3 === 0 ? "运行中" : index % 3 === 1 ? "等待审批" : "已完成",
        usageLabelZh: `${(index + 1) * 120} 词元`,
        atMs: frozenTimeOffsetMs(index),
      })),
      columnAlignmentStable: true,
    },
  },
  "mw-side-by-side": {
    id: "mw-side-by-side",
    titleZh: "并排双栏流式完成",
    coverageZh: "并排答双栏流式完成态（「留下这一边 / 都不留」动作条）。",
    viewports: viewportsFor("mw-side-by-side"),
    themes: SCENARIO_THEMES,
    content: {
      leftColumnLabelZh: "方案一",
      rightColumnLabelZh: "方案二",
      keepThisSideLabelZh: "留下这一边",
      keepNeitherLabelZh: "都不留",
      completionStateZh: "已完成",
    },
  },
  "mw-diff-panel": {
    id: "mw-diff-panel",
    titleZh: "差异审阅面板",
    coverageZh: "右侧差异审阅文件树 + 代码差异视图。",
    viewports: viewportsFor("mw-diff-panel"),
    themes: SCENARIO_THEMES,
    content: {
      fileTree: [
        { path: "src/a.ts", statusZh: "新增" },
        { path: "src/b.ts", statusZh: "修改" },
        { path: "src/c.ts", statusZh: "删除" },
      ],
      diffHunks: [
        {
          file: "src/b.ts",
          hunkHeader: "@@ -1,3 +1,3 @@",
          lines: [
            { kind: "context", text: "未改动行" },
            { kind: "remove", text: "旧内容" },
            { kind: "add", text: "新内容" },
          ],
        },
      ],
    },
  },
  "mw-offline-recover": {
    id: "mw-offline-recover",
    titleZh: "断线与恢复提示",
    coverageZh: "断线离线横幅 + 声部「断线前在奏」+ 写按钮禁用态。",
    viewports: viewportsFor("mw-offline-recover"),
    themes: SCENARIO_THEMES,
    content: {
      bannerLabelZh: "已断线，正在重连",
      voiceHintZh: "断线前在奏",
      writeButtonDisabled: true,
      writeButtonLabelZh: "发送",
      lastOnlineAtMs: frozenTimeOffsetMs(-5),
    },
  },
  "mw-lock-curtain": {
    id: "mw-lock-curtain",
    titleZh: "锁屏幕布",
    coverageZh: "锁屏幕布 + 密码框 + 冷却提示态。",
    viewports: viewportsFor("mw-lock-curtain"),
    themes: SCENARIO_THEMES,
    content: {
      curtainTitleZh: "已锁屏",
      passwordPlaceholderZh: "输入密码解锁",
      cooldownHintZh: "尝试过往过频繁，请稍后再试",
      cooldownRemainingSeconds: 30,
    },
  },
};

/**
 * Returns a fresh deep copy of the named scenario's fixture. Each call
 * returns an independent object graph — mutating the result never affects
 * the shared table or any other caller's copy, and two calls for the same
 * id are structurally identical (deterministic).
 */
export function getScenario(id: ScenarioId): ScenarioFixture {
  return structuredClone(SCENARIO_TABLE[id]);
}

/** All 12 scenario fixtures, deep-cloned, in §5.3's table order. */
export function getAllScenarios(): readonly ScenarioFixture[] {
  return SCENARIO_IDS.map((id) => getScenario(id));
}
