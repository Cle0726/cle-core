// Boot adapter for the 8 K6-26 laolao-sidebar.js pure helper modules.
// Publishes a single frozen namespace under window.Pinkie.sidebarHelpers so
// native components and legacy adapters share one typed implementation without
// creating new window.__* globals or adding DOM observers.

import {
  mapSessionSearchResults,
  paletteProjectMatch,
  projectCommandPaletteItem,
  type PaletteSessionItem,
  type SessionSearchResultItem,
} from "../../lib/palette-sidebar-commands/shaping.ts";
import {
  isCancellableReviewPhase,
  isIdleReviewPhase,
  isTerminalReviewPhase,
  reviewDismissDelayMs,
  reviewPhaseText,
  reviewPollDelayMs,
  reviewStatusText,
  tierLabel,
  type ReviewPhase,
  type ReviewStatus,
} from "../../lib/reasoning-review/text.ts";
import {
  archiveChildPromptCopy,
  defaultArchiveChoiceForRunningChildren,
  isArchiveChildChoice,
  normalizeRunningChildren,
  type ArchiveChildChoice,
  type ArchiveChildPromptCopy,
} from "../../lib/session-archive/choice.ts";
import {
  connectionState,
  connectionStateLabel,
  type ConnectionState,
} from "../../lib/sidebar-connection/status.ts";
import {
  findDuplicateFolderOwner,
  findProjectByFolder,
  placementProjectNameBase,
  sameFolder,
  sessionLabelBase,
  uniquePlacementProjectName,
  uniqueProjectName,
  uniqueSessionLabel,
} from "../../lib/sidebar-project-naming/naming.ts";
import { installSidebarToast } from "../../lib/sidebar-publish/toast.ts";
import {
  isTextFullyShown,
  tooltipPosition,
  type NodeOverflowMetrics,
  type Rect,
  type Size,
  type Viewport,
} from "../../lib/sidebar-tooltip/geometry.ts";
import {
  isReasoningEligibleSessionKey,
  parseEffortChoice,
  parseReasoningTier,
  resolveEffortLevel,
  type EffortChoice,
  type ReasoningTier,
} from "./sidebar-effort.ts";
import {
  isNewSessionShortcutEvent,
  type ShortcutEventInput,
} from "./sidebar-new-session-shortcut.ts";

export interface PinkieSidebarHelpersApi {
  readonly version: 1;
  readonly palette: Readonly<{
    paletteProjectMatch: typeof paletteProjectMatch;
    mapSessionSearchResults: typeof mapSessionSearchResults;
    projectCommandPaletteItem: typeof projectCommandPaletteItem;
  }>;
  readonly reasoningReview: Readonly<{
    tierLabel: typeof tierLabel;
    reviewPhaseText: typeof reviewPhaseText;
    reviewStatusText: typeof reviewStatusText;
    isTerminalReviewPhase: typeof isTerminalReviewPhase;
    isIdleReviewPhase: typeof isIdleReviewPhase;
    isCancellableReviewPhase: typeof isCancellableReviewPhase;
    reviewDismissDelayMs: typeof reviewDismissDelayMs;
    reviewPollDelayMs: typeof reviewPollDelayMs;
  }>;
  readonly sessionArchive: Readonly<{
    isArchiveChildChoice: typeof isArchiveChildChoice;
    normalizeRunningChildren: typeof normalizeRunningChildren;
    archiveChildPromptCopy: typeof archiveChildPromptCopy;
    defaultArchiveChoiceForRunningChildren: typeof defaultArchiveChoiceForRunningChildren;
  }>;
  readonly connection: Readonly<{
    connectionState: typeof connectionState;
    connectionStateLabel: typeof connectionStateLabel;
  }>;
  readonly projectNaming: Readonly<{
    sameFolder: typeof sameFolder;
    uniqueProjectName: typeof uniqueProjectName;
    findDuplicateFolderOwner: typeof findDuplicateFolderOwner;
    sessionLabelBase: typeof sessionLabelBase;
    uniqueSessionLabel: typeof uniqueSessionLabel;
    findProjectByFolder: typeof findProjectByFolder;
    placementProjectNameBase: typeof placementProjectNameBase;
    uniquePlacementProjectName: typeof uniquePlacementProjectName;
  }>;
  readonly tooltip: Readonly<{
    tooltipPosition: typeof tooltipPosition;
    isTextFullyShown: typeof isTextFullyShown;
  }>;
  readonly effort: Readonly<{
    isReasoningEligibleSessionKey: typeof isReasoningEligibleSessionKey;
    parseReasoningTier: typeof parseReasoningTier;
    parseEffortChoice: typeof parseEffortChoice;
    resolveEffortLevel: typeof resolveEffortLevel;
  }>;
  readonly shortcut: Readonly<{
    isNewSessionShortcutEvent: typeof isNewSessionShortcutEvent;
  }>;
}

export type {
  ArchiveChildChoice,
  ArchiveChildPromptCopy,
  ConnectionState,
  EffortChoice,
  NodeOverflowMetrics,
  PaletteSessionItem,
  ReasoningTier,
  Rect,
  ReviewPhase,
  ReviewStatus,
  SessionSearchResultItem,
  ShortcutEventInput,
  Size,
  Viewport,
};

type PinkieHostWindow = {
  Pinkie?: Record<string, unknown>;
};

export function installSidebarHelpersBoot(
  win: PinkieHostWindow | null = typeof window !== "undefined"
    ? (window as unknown as PinkieHostWindow)
    : null,
): PinkieSidebarHelpersApi | null {
  if (!win) {
    return null;
  }
  // Shared public toast has page lifetime, even before Lit mounts the sidebar.
  // A synthetic host (including unit test fixtures) must not affect the page.
  if (typeof window !== "undefined" && win === (window as unknown as PinkieHostWindow)) {
    installSidebarToast(window);
  }
  const pinkie = (win.Pinkie ??= {});
  if (pinkie.sidebarHelpers) {
    return null;
  }
  const api: PinkieSidebarHelpersApi = Object.freeze({
    version: 1,
    palette: Object.freeze({
      paletteProjectMatch,
      mapSessionSearchResults,
      projectCommandPaletteItem,
    }),
    reasoningReview: Object.freeze({
      tierLabel,
      reviewPhaseText,
      reviewStatusText,
      isTerminalReviewPhase,
      isIdleReviewPhase,
      isCancellableReviewPhase,
      reviewDismissDelayMs,
      reviewPollDelayMs,
    }),
    sessionArchive: Object.freeze({
      isArchiveChildChoice,
      normalizeRunningChildren,
      archiveChildPromptCopy,
      defaultArchiveChoiceForRunningChildren,
    }),
    connection: Object.freeze({
      connectionState,
      connectionStateLabel,
    }),
    projectNaming: Object.freeze({
      sameFolder,
      uniqueProjectName,
      findDuplicateFolderOwner,
      sessionLabelBase,
      uniqueSessionLabel,
      findProjectByFolder,
      placementProjectNameBase,
      uniquePlacementProjectName,
    }),
    tooltip: Object.freeze({
      tooltipPosition,
      isTextFullyShown,
    }),
    effort: Object.freeze({
      isReasoningEligibleSessionKey,
      parseReasoningTier,
      parseEffortChoice,
      resolveEffortLevel,
    }),
    shortcut: Object.freeze({
      isNewSessionShortcutEvent,
    }),
  });
  pinkie.sidebarHelpers = api;
  return api;
}
