/**
 * Pure, Lit-free state and helpers for the session metadata / inline-title-edit
 * card (`apps/metre-web/src/components/session-meta/metre-session-meta.ts`),
 * covering K8-3-FRONTEND-DESIGN.md §3.4 B row 5 (inline edit: `Escape` only
 * cancels the current inline edit and returns focus, without closing the
 * outer score/drawer overlay) and §3.1's session-detail "pinned summary
 * preview" (must not leak a fragment of the body text while the session is
 * locked).
 *
 * No DOM, no gateway access, no third-party brand names.
 */

export interface TitleEditState {
  readonly original: string;
  readonly draft: string;
  readonly editing: boolean;
}

/** The initial, not-editing state for a session title. */
export function initialTitleEditState(original: string): TitleEditState {
  return { original, draft: original, editing: false };
}

/** Enters inline-edit mode, seeding the draft from the current title. */
export function beginTitleEdit(state: TitleEditState): TitleEditState {
  return { ...state, draft: state.original, editing: true };
}

/** Updates the in-progress draft; a no-op outside of edit mode. */
export function updateTitleDraft(state: TitleEditState, draft: string): TitleEditState {
  if (!state.editing) {
    return state;
  }
  return { ...state, draft };
}

/** Whether the draft differs from the committed title (ignoring surrounding whitespace). */
export function isTitleDraftDirty(state: TitleEditState): boolean {
  return state.editing && state.draft.trim() !== state.original.trim();
}

export interface TitleCommitResult {
  readonly state: TitleEditState;
  /** The title to persist, or null when nothing changed and no write is needed. */
  readonly committed: string | null;
}

/**
 * Commits the draft. An empty or whitespace-only draft falls back to the
 * original title instead of saving a blank one; when the (possibly
 * fallen-back) title equals the original, nothing is reported as committed
 * so the caller doesn't fire a no-op write.
 */
export function commitTitleEdit(state: TitleEditState): TitleCommitResult {
  if (!state.editing) {
    return { state, committed: null };
  }
  const trimmed = state.draft.trim();
  const finalTitle = trimmed.length > 0 ? trimmed : state.original;
  const nextState: TitleEditState = { original: finalTitle, draft: finalTitle, editing: false };
  const committed = finalTitle !== state.original ? finalTitle : null;
  return { state: nextState, committed };
}

/** Cancels the in-progress edit, discarding the draft; a no-op outside of edit mode. */
export function cancelTitleEdit(state: TitleEditState): TitleEditState {
  if (!state.editing) {
    return state;
  }
  return { ...state, draft: state.original, editing: false };
}

export interface TitleEscapeResult {
  readonly state: TitleEditState;
  /**
   * True when the inline edit consumed `Escape`: the caller must stop the
   * event from bubbling to the outer score/drawer overlay (so that overlay
   * does not also close) and return focus to the title trigger. False when
   * there was no inline edit in progress, so the event should be left to
   * bubble normally.
   */
  readonly consumed: boolean;
}

/** Decides what `Escape` should do to the title edit, per the §3.4 B row-5 contract. */
export function handleTitleEscape(state: TitleEditState): TitleEscapeResult {
  if (!state.editing) {
    return { state, consumed: false };
  }
  return { state: cancelTitleEdit(state), consumed: true };
}

export interface WorktreeChipsModel {
  readonly workdir?: string | null;
  readonly branch?: string | null;
  readonly worktree?: string | null;
}

export interface WorktreeChips {
  readonly workdir: string | null;
  readonly branch: string | null;
  readonly worktree: string | null;
}

const PATH_SEPARATOR_PATTERN = /[\\/]/;

/**
 * Redacts an absolute local filesystem path down to its last one or two
 * segments (e.g. `C:\Users\jane\Projects\cle-core\apps\metre-web` ->
 * `…\apps\metre-web`), so a chip never exposes the user's full local
 * directory layout. Returns null for an empty or missing path.
 */
export function redactPath(path: string | undefined | null): string | null {
  if (!path) {
    return null;
  }
  const separator = path.includes("\\") ? "\\" : "/";
  const segments = path.split(PATH_SEPARATOR_PATTERN).filter((segment) => segment.length > 0);
  if (segments.length === 0) {
    return null;
  }
  const tail = segments.slice(-2);
  const prefix = segments.length > tail.length ? `…${separator}` : "";
  return `${prefix}${tail.join(separator)}`;
}

/** Trims a branch name; returns null for an empty or missing one. */
export function branchLabel(branch: string | undefined | null): string | null {
  const trimmed = branch?.trim() ?? "";
  return trimmed.length > 0 ? trimmed : null;
}

/** Builds the redacted display values for the workdir / branch / worktree chip row. */
export function buildWorktreeChips(model: WorktreeChipsModel): WorktreeChips {
  return {
    workdir: redactPath(model.workdir),
    branch: branchLabel(model.branch),
    worktree: redactPath(model.worktree),
  };
}

export interface PinnedSummaryModel {
  readonly text: string;
  readonly locked: boolean;
}

/**
 * Placeholder shown instead of the real pinned summary while the session is
 * locked (Metre lock-gate curtain up): a fixed, generic string that never
 * contains any fragment of the real text.
 */
export const PINNED_SUMMARY_LOCKED_PLACEHOLDER = "\u4f1a\u8bdd\u5185\u5bb9\u5df2\u9501\u5b9a";

/** The text to render for the pinned summary preview, respecting the locked state. */
export function pinnedSummaryPreview(model: PinnedSummaryModel): string {
  if (model.locked) {
    return PINNED_SUMMARY_LOCKED_PLACEHOLDER;
  }
  return model.text;
}
