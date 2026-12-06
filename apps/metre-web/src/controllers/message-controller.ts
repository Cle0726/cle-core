// Message-list assembly controller (K8-3 装配编排层).
//
// Wires together four already-merged pure modules into one coherent,
// DOM-free view-state container for the message timeline, without touching
// any of their owning components or `metre-app.ts`:
//  - state/thread-store.ts                    : turn-item projection +
//    bottom-stick decision (`shouldStickToBottom`)
//  - state/turn-version-store.ts              : per-turn multi-version
//    switch index (retry / side-by-side compare navigation)
//  - components/tool-cards/tool-card-state.ts : per-card collapse/expand
//    view model (`buildToolCardView` always rebuilds collapsed; this
//    controller overlays the user's own expand/collapse choice on top)
//  - components/code-block/code-block-state.ts: per-block line-number /
//    word-wrap toggles + overlong-code folding
//  - components/assist/scroll-anchor.ts       : <=48px bottom-stick
//    tolerance (`BOTTOM_STICK_TOLERANCE_PX`) behind `reportScroll`
//
// This module and its test file are the entire scope of this PR. It does
// not create `controllers/index.ts` (avoids a cross-PR barrel-file
// collision), and does not import from or modify `metre-app.ts`, any
// `components/**` source file, or the legacy Control UI. No DOM access (no
// bare `window.`/`document.`), no gateway access, no third-party brand
// names.
//
// Every per-item sub-state (tool-card expansion, code-block view state,
// turn-version model) is keyed by a caller-supplied stable id and read with
// each module's own documented default on first access, so a freshly-seen
// id never needs special-case initialization from the host. `prune*`
// methods let a host drop stale entries once their items scroll out of the
// retained timeline window, so these maps never grow unbounded across a
// long-lived session.

import {
  projectTurnItems,
  shouldStickToBottom,
  type ScrollAnchorInput,
  type ThreadTurnItem,
} from "../state/thread-store.js";
import {
  adoptVersion,
  appendVersion,
  clearAdoption,
  createTurnVersionModel,
  goToNextVersion,
  goToPreviousVersion,
  goToVersion,
  removeDraftVersion,
  type TurnVersion,
  type TurnVersionModel,
} from "../state/turn-version-store.js";
import { buildToolCardView, type ToolCardView } from "../components/tool-cards/tool-card-state.js";
import {
  DEFAULT_CODE_BLOCK_VIEW_STATE,
  foldCodeLines,
  toggleLineNumbers,
  toggleWrapLines,
  type CodeBlockViewState,
  type CodeFoldOptions,
  type CodeFoldResult,
} from "../components/code-block/code-block-state.js";
import {
  BOTTOM_STICK_TOLERANCE_PX,
  distanceFromBottom,
  isNearBottom,
  type ScrollAnchorSnapshot,
  type StickDecision,
} from "../components/assist/scroll-anchor.js";

export interface MessageListControllerOptions {
  /** Overrides the bottom-stick tolerance used by `reportScroll` (default 48px per §3.3). */
  readonly bottomStickTolerancePx?: number;
}

/**
 * Unified, DOM-free view-state container for one thread's message list.
 * Owns three independent per-id state slices (tool cards, code blocks, turn
 * versions) plus the thread-level timeline projection and bottom-stick
 * decision, so a host component reads every piece of view state this list
 * needs from one place instead of re-deriving it against each pure module
 * separately.
 */
export class MessageListController {
  private readonly bottomStickTolerancePx: number;

  private projectedItems: readonly ThreadTurnItem[] = [];
  private pinned = true;
  private wasAtBottom = true;
  private isUserScrolledUp = false;
  private previousItemCount = 0;

  private readonly toolCardExpanded = new Map<string, boolean>();
  private readonly codeBlockViewStates = new Map<string, CodeBlockViewState>();
  private readonly codeBlockFoldExpanded = new Map<string, boolean>();
  private readonly turnVersionModels = new Map<string, TurnVersionModel>();

  constructor(options: MessageListControllerOptions = {}) {
    this.bottomStickTolerancePx = options.bottomStickTolerancePx ?? BOTTOM_STICK_TOLERANCE_PX;
  }

  // ---- Timeline turn-item projection --------------------------------------

  /** Currently projected, sequence-ordered turn-items. */
  get items(): readonly ThreadTurnItem[] {
    return this.projectedItems;
  }

  /**
   * Re-projects the given raw envelope window and updates the bottom-stick
   * decision for the resulting item-count change, mirroring the contract
   * `metre-timeline.ts` already applies against `shouldStickToBottom` (a
   * deliberate upward scroll always wins; an unchanged/grown item count
   * preserves whatever bottom-anchored state was already in effect).
   * Returns the newly projected items for convenience.
   */
  setEvents(events: readonly unknown[]): readonly ThreadTurnItem[] {
    const items = projectTurnItems(events);
    const nextItemCount = items.length;
    const input: ScrollAnchorInput = {
      wasAtBottom: this.wasAtBottom,
      isUserScrolledUp: this.isUserScrolledUp,
      previousItemCount: this.previousItemCount,
      nextItemCount,
    };
    this.pinned = shouldStickToBottom(input);
    this.previousItemCount = nextItemCount;
    this.projectedItems = items;
    return items;
  }

  /** Whether the timeline should currently be auto-scrolled to the bottom. */
  get isPinnedToBottom(): boolean {
    return this.pinned;
  }

  // ---- Scroll anchor (<=48px stick / scroll-up) ---------------------------

  /**
   * Reports a fresh scroll geometry snapshot (e.g. from a host's `scroll`
   * handler) and returns the resulting stick decision. Updates the
   * `wasAtBottom`/`isUserScrolledUp` flags `setEvents` reads on its next
   * call -- the same two-way binding `metre-timeline.ts` keeps between its
   * own `handleScroll` and `updated`.
   */
  reportScroll(snapshot: ScrollAnchorSnapshot): StickDecision {
    const distancePx = distanceFromBottom(snapshot);
    const atBottom = isNearBottom(distancePx, this.bottomStickTolerancePx);
    this.wasAtBottom = atBottom;
    this.isUserScrolledUp = !atBottom;
    this.pinned = atBottom;
    return atBottom ? "stick" : "lock";
  }

  /** Call when the user taps "back to bottom" -- re-engages stick unconditionally. */
  reportBackToBottom(): void {
    this.wasAtBottom = true;
    this.isUserScrolledUp = false;
    this.pinned = true;
  }

  // ---- Tool / command cards ------------------------------------------------

  /**
   * Builds (or rebuilds) a card's view model from its latest envelope
   * payload, overlaying this controller's own remembered expand/collapse
   * state so a card the user already expanded stays expanded across a
   * streaming update that otherwise rebuilds the view from scratch
   * (`buildToolCardView` always returns a freshly collapsed `expanded:
   * false`, per its own "never auto-expand" contract).
   */
  getToolCardView(id: string, payload: unknown): ToolCardView {
    const view = buildToolCardView(id, payload);
    const expanded = this.toolCardExpanded.get(id) ?? false;
    return expanded === view.expanded ? view : { ...view, expanded };
  }

  /** Flips a card's expand/collapse state. Returns the new state. */
  toggleToolCardExpanded(id: string): boolean {
    const next = !(this.toolCardExpanded.get(id) ?? false);
    this.toolCardExpanded.set(id, next);
    return next;
  }

  isToolCardExpanded(id: string): boolean {
    return this.toolCardExpanded.get(id) ?? false;
  }

  /** Drops remembered expand state for ids no longer in the retained window. */
  pruneToolCards(liveIds: ReadonlySet<string>): void {
    pruneMapKeys(this.toolCardExpanded, liveIds);
  }

  // ---- Code blocks ----------------------------------------------------------

  /** Current line-numbers/wrap view state for a block, defaulting to `DEFAULT_CODE_BLOCK_VIEW_STATE`. */
  getCodeBlockViewState(id: string): CodeBlockViewState {
    return this.codeBlockViewStates.get(id) ?? DEFAULT_CODE_BLOCK_VIEW_STATE;
  }

  toggleCodeBlockLineNumbers(id: string): CodeBlockViewState {
    const next = toggleLineNumbers(this.getCodeBlockViewState(id));
    this.codeBlockViewStates.set(id, next);
    return next;
  }

  toggleCodeBlockWrap(id: string): CodeBlockViewState {
    const next = toggleWrapLines(this.getCodeBlockViewState(id));
    this.codeBlockViewStates.set(id, next);
    return next;
  }

  /** Whether a block's explicit "show full code" expansion is in effect. */
  isCodeBlockExpanded(id: string): boolean {
    return this.codeBlockFoldExpanded.get(id) ?? false;
  }

  /** Sets a block's explicit fold-expansion override (e.g. the user clicked "show N more lines"). */
  setCodeBlockExpanded(id: string, expanded: boolean): void {
    this.codeBlockFoldExpanded.set(id, expanded);
  }

  /**
   * Folds a block's lines per `foldCodeLines`, applying this controller's
   * own remembered expansion override unless the caller passes an explicit
   * `expanded` option (which wins, matching `foldCodeLines`'s own
   * precedence).
   */
  getCodeFold(id: string, lines: readonly string[], options: CodeFoldOptions = {}): CodeFoldResult {
    const expanded = options.expanded ?? this.isCodeBlockExpanded(id);
    return foldCodeLines(lines, { ...options, expanded });
  }

  pruneCodeBlocks(liveIds: ReadonlySet<string>): void {
    pruneMapKeys(this.codeBlockViewStates, liveIds);
    pruneMapKeys(this.codeBlockFoldExpanded, liveIds);
  }

  // ---- Turn multi-version switch index --------------------------------------

  /** The turn's version model, or `undefined` if no version has been recorded for it yet. */
  getTurnVersionModel(turnId: string): TurnVersionModel | undefined {
    return this.turnVersionModels.get(turnId);
  }

  /**
   * Starts a turn's version history with its first version. A no-op
   * (returns the existing model unchanged) if the turn already has one --
   * callers should use `appendTurnVersion` for every subsequent retry.
   */
  startTurnVersions(turnId: string, first: TurnVersion): TurnVersionModel {
    const existing = this.turnVersionModels.get(turnId);
    if (existing) {
      return existing;
    }
    const model = createTurnVersionModel(first);
    this.turnVersionModels.set(turnId, model);
    return model;
  }

  /** Appends a retried/compared version to a turn, starting its model first if this is the first version seen. */
  appendTurnVersion(turnId: string, version: TurnVersion): TurnVersionModel {
    const existing = this.turnVersionModels.get(turnId);
    const next = existing ? appendVersion(existing, version) : createTurnVersionModel(version);
    this.turnVersionModels.set(turnId, next);
    return next;
  }

  goToPreviousTurnVersion(turnId: string): TurnVersionModel | undefined {
    return this.updateTurnVersionModel(turnId, goToPreviousVersion);
  }

  goToNextTurnVersion(turnId: string): TurnVersionModel | undefined {
    return this.updateTurnVersionModel(turnId, goToNextVersion);
  }

  goToTurnVersion(turnId: string, versionId: string): TurnVersionModel | undefined {
    return this.updateTurnVersionModel(turnId, (model) => goToVersion(model, versionId));
  }

  adoptTurnVersion(turnId: string, versionId: string): TurnVersionModel | undefined {
    return this.updateTurnVersionModel(turnId, (model) => adoptVersion(model, versionId));
  }

  clearTurnVersionAdoption(turnId: string): TurnVersionModel | undefined {
    return this.updateTurnVersionModel(turnId, clearAdoption);
  }

  removeDraftTurnVersion(turnId: string, versionId: string): TurnVersionModel | undefined {
    return this.updateTurnVersionModel(turnId, (model) => removeDraftVersion(model, versionId));
  }

  pruneTurnVersions(liveIds: ReadonlySet<string>): void {
    pruneMapKeys(this.turnVersionModels, liveIds);
  }

  private updateTurnVersionModel(
    turnId: string,
    step: (model: TurnVersionModel) => TurnVersionModel,
  ): TurnVersionModel | undefined {
    const existing = this.turnVersionModels.get(turnId);
    if (!existing) {
      return undefined;
    }
    const next = step(existing);
    this.turnVersionModels.set(turnId, next);
    return next;
  }
}

function pruneMapKeys<V>(map: Map<string, V>, liveIds: ReadonlySet<string>): void {
  // Deleting a not-yet-visited key during Map iteration is well-defined (the
  // spec-guaranteed insertion-order iterator simply skips it), so this can
  // iterate the live Map directly without first copying its keys to an array.
  for (const key of map.keys()) {
    if (!liveIds.has(key)) {
      map.delete(key);
    }
  }
}
