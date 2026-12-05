// Control UI module for the K6-26 sidebar archive-with-running-children
// prompt. Migrated from laolao-sidebar.js section 4 ("归档子会话"):
// archiveChildChoice() built and showed a modal dialog, then resolved to the
// user's pick. This module keeps only the pure projections — the running-
// children count normalization, the dialog copy, the choice-shape guard, and
// the "skip the dialog when nothing is running" default — with zero DOM,
// zero window globals, and no event wiring. The caller (still in the
// injection layer, or a future DOM-facing module) is responsible for
// actually building and showing the dialog from this copy.

/** The three buttons the archive-with-running-children dialog can resolve to. */
export type ArchiveChildChoice = "stop" | "parent" | "cancel";

const ARCHIVE_CHILD_CHOICES: ReadonlySet<string> = new Set(["stop", "parent", "cancel"]);

/** Narrows an unknown resolved value to a valid ArchiveChildChoice. */
export function isArchiveChildChoice(value: unknown): value is ArchiveChildChoice {
  return typeof value === "string" && ARCHIVE_CHILD_CHOICES.has(value);
}

/**
 * Normalizes a running-children count from `pinkie.session.lineage` (which
 * may be missing, negative, NaN/Infinity, or a numeric string) down to a
 * non-negative finite integer-ish number. Mirrors the source's
 * `Math.max(0, Number(lineage.states?.[key]?.runningChildren) || 0)`.
 */
export function normalizeRunningChildren(value: unknown): number {
  const asNumber = Number(value);
  if (!Number.isFinite(asNumber) || asNumber <= 0) {
    return 0;
  }
  return asNumber;
}

export interface ArchiveChildPromptCopy {
  title: string;
  ariaLabel: string;
  body: string;
  actions: {
    stop: string;
    parent: string;
    cancel: string;
  };
}

/**
 * The archive-with-running-children dialog copy for a given running count.
 * The count is normalized first, so an invalid input renders as "0" rather
 * than "NaN" or a negative number.
 */
export function archiveChildPromptCopy(runningChildren: unknown): ArchiveChildPromptCopy {
  const count = normalizeRunningChildren(runningChildren);
  const title = `还有 ${count} 个子会话在跑`;
  return {
    title,
    ariaLabel: title,
    body: "这些子会话可能仍在运行或等待启动。",
    actions: {
      stop: "一起停掉并归档",
      parent: "让它们跑完再说（只归档父会话）",
      cancel: "取消",
    },
  };
}

/**
 * The archive choice to use without asking the user, or null when the
 * dialog must be shown. Mirrors the source's
 * `running ? await archiveChildChoice(running) : 'parent'`: zero (or an
 * invalid/negative) running-children count skips the prompt and archives
 * the parent session directly; any positive count means the caller must
 * show the dialog and use the user's resolved ArchiveChildChoice instead.
 */
export function defaultArchiveChoiceForRunningChildren(
  runningChildren: unknown,
): ArchiveChildChoice | null {
  return normalizeRunningChildren(runningChildren) > 0 ? null : "parent";
}
