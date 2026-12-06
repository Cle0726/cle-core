// Pure view-model builder for the Metre topbar (K8-3 topbar).
// No DOM, no gateway access, no third-party brand names -- this module only
// turns already-resolved inputs (the current session's label, the running-
// session count, which pane-controller surface is open, and the Metre lock
// status) into plain data that the Lit view in metre-topbar.ts renders
// without any branching of its own.

import type { PaneMode } from "../../controllers/pane-controller.ts";

/**
 * The three pane surfaces the topbar itself can switch to directly
 * ("总谱 / 差异 / 工作台"). The other `PaneMode` values (`sessions` / `compare` /
 * `memory-editor`) are opened from elsewhere in the shell and are only read
 * back here to know when none of this group's buttons should show active.
 */
export type TopbarPaneMode = "score" | "diff" | "workbench";

export const TOPBAR_PANE_MODES: readonly TopbarPaneMode[] = ["score", "diff", "workbench"];

const TOPBAR_PANE_LABELS: Readonly<Record<TopbarPaneMode, string>> = {
  score: "总谱",
  diff: "差异",
  workbench: "工作台",
};

/** Chinese label for one of the topbar's own pane buttons. */
export function topbarPaneLabel(mode: TopbarPaneMode): string {
  return TOPBAR_PANE_LABELS[mode];
}

function isTopbarPaneMode(mode: PaneMode | null): mode is TopbarPaneMode {
  return mode === "score" || mode === "diff" || mode === "workbench";
}

const LOCKED_TITLE_PLACEHOLDER = "Metre 已锁定";
const DEFAULT_SESSION_TITLE = "新会话";

export interface TopbarViewModel {
  /** Session title to show, or the locked placeholder when the real title must not leak. */
  readonly title: string;
  /** True when `title` is the locked placeholder rather than the real session label. */
  readonly titleHidden: boolean;
  /** Raw running-session count, clamped to zero or above. */
  readonly runningCount: number;
  /** Chinese "在跑 N" label for the running pill, or null when nothing is running (pill hidden). */
  readonly runningLabel: string | null;
  /**
   * Which of the topbar's own three pane buttons is currently active, or
   * null when the pane is closed or showing a surface the topbar has no
   * button for (e.g. "sessions").
   */
  readonly activeTopbarPane: TopbarPaneMode | null;
  readonly locked: boolean;
  /**
   * True while Metre is locked: the sidebar hamburger, the running pill,
   * and the pane-switch buttons must all be disabled so a locked screen
   * cannot reveal or navigate to session content. Theme, lock, and
   * shortcuts-help stay enabled -- they carry no session data.
   */
  readonly writeDisabled: boolean;
}

export interface TopbarViewModelInput {
  readonly sessionLabel?: string | undefined;
  readonly runningCount: number;
  readonly activePaneMode: PaneMode | null;
  readonly locked: boolean;
}

export function buildTopbarViewModel(input: TopbarViewModelInput): TopbarViewModel {
  const titleHidden = input.locked;
  const rawTitle =
    input.sessionLabel !== undefined && input.sessionLabel.length > 0
      ? input.sessionLabel
      : DEFAULT_SESSION_TITLE;
  const runningCount = Math.max(0, input.runningCount);
  return {
    title: titleHidden ? LOCKED_TITLE_PLACEHOLDER : rawTitle,
    titleHidden,
    runningCount,
    runningLabel: runningCount > 0 ? `在跑 ${runningCount}` : null,
    activeTopbarPane: isTopbarPaneMode(input.activePaneMode) ? input.activePaneMode : null,
    locked: input.locked,
    writeDisabled: input.locked,
  };
}
