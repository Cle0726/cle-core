// Pure project-memory list + inline-edit state machine. No DOM, no gateway access.
//
// Fixes the long-skipped `metre-board-button-contract-e2e` dead code (legacy
// `laolao-metre-board-data.js` memoryNode): pressing Escape while a memory item is being
// edited inline must cancel the edit and return focus to the "编辑" trigger, WITHOUT
// closing the enclosing panel/drawer (总谱). Legacy achieved this with a document-capture
// Escape listener that races the input's own listener; here the arbitration is explicit:
// `handleMemoryEditKeydown` only reports `handled: true` while an item is actively being
// edited, so the caller knows to stopPropagation/preventDefault and the outer board-level
// Escape handler never sees the event. When no item is being edited, `handled: false` lets
// the event fall through untouched so the outer panel's own Escape (closing the whole board)
// keeps working exactly as before.
//
// Matches K8-3-FRONTEND-DESIGN.md §3.4 table B row 5 ("行内输入/编辑态" priority layer):
// Escape only cancels the inline edit and returns focus, never propagates to close the total
// score/drawer; IME composition (`isComposing || keyCode === 229`) is let through untouched
// at priority 1, above every other layer including this one.

export interface MemoryItem {
  readonly id: string;
  readonly category: string;
  readonly categoryName: string;
  readonly text: string;
  readonly pinned: boolean;
  readonly updatedAt: number;
}

/** Mirrors the legacy `input.maxLength = 400` guard on the inline edit field. */
export const MAX_MEMORY_TEXT_LENGTH = 400;

export interface MemoryEditState {
  /** Id of the item currently being edited, or null when no edit is in progress. */
  readonly editingId: string | null;
  /** Live draft text of the in-progress edit. Meaningless when `editingId` is null. */
  readonly draft: string;
}

export const INITIAL_MEMORY_EDIT_STATE: MemoryEditState = { editingId: null, draft: "" };

function limitDraft(text: string): string {
  // A supplementary character starting in the last slot needs two UTF-16 units.
  const end = (text.codePointAt(MAX_MEMORY_TEXT_LENGTH - 1) ?? 0) > 0xffff
    ? MAX_MEMORY_TEXT_LENGTH - 1
    : MAX_MEMORY_TEXT_LENGTH;
  return text.slice(0, end);
}

/** Enters edit mode for `item`, seeding the draft with its current text. */
export function startMemoryEdit(item: MemoryItem): MemoryEditState {
  return { editingId: item.id, draft: limitDraft(item.text) };
}

/** Updates the live draft while editing. A no-op (returns `state` unchanged) when not editing. */
export function updateMemoryDraft(state: MemoryEditState, draft: string): MemoryEditState {
  if (state.editingId === null) {
    return state;
  }
  return { ...state, draft: limitDraft(draft) };
}

/** Cancels the in-progress edit, discarding the draft. A no-op when not editing. */
export function cancelMemoryEdit(state: MemoryEditState): MemoryEditState {
  if (state.editingId === null) {
    return state;
  }
  return INITIAL_MEMORY_EDIT_STATE;
}

export type MemoryEditCommitResult =
  | { readonly ok: true; readonly id: string; readonly text: string; readonly nextState: MemoryEditState }
  | { readonly ok: false; readonly reason: "not-editing" | "empty" };

/**
 * Validates and "commits" the draft (the caller is responsible for actually persisting it,
 * e.g. via the gateway RPC) -- mirrors the legacy `input.value.trim()` empty-value guard,
 * which silently no-ops on an empty/whitespace-only draft rather than saving a blank memory.
 */
export function commitMemoryEdit(state: MemoryEditState): MemoryEditCommitResult {
  if (state.editingId === null) {
    return { ok: false, reason: "not-editing" };
  }
  const trimmed = state.draft.trim();
  if (trimmed.length === 0) {
    return { ok: false, reason: "empty" };
  }
  return { ok: true, id: state.editingId, text: trimmed, nextState: INITIAL_MEMORY_EDIT_STATE };
}

export interface MemoryEditKeyEvent {
  readonly key: string;
  readonly isComposing: boolean;
  readonly keyCode?: number;
}

/** True while an IME is composing text -- must be let through untouched (priority 1). */
export function isMemoryEditImeEvent(event: MemoryEditKeyEvent): boolean {
  return event.isComposing || event.keyCode === 229;
}

export type MemoryEditKeyOutcome =
  | { readonly handled: true; readonly action: "cancel"; readonly editedId: string; readonly nextState: MemoryEditState }
  | { readonly handled: true; readonly action: "commit"; readonly editedId: string; readonly result: MemoryEditCommitResult }
  | { readonly handled: false };

/**
 * Arbitrates a keydown while rendering a memory item (editing or not). Returns
 * `handled: false` whenever this layer has nothing to say -- not currently editing, or an
 * IME composition in progress -- so the caller lets the event propagate untouched (e.g. to
 * the outer panel's own Escape-closes-everything handler). Returns `handled: true` only for
 * Escape/Enter while actively editing, so the caller stopPropagation/preventDefault's the
 * event and keeps it from ever reaching that outer handler.
 */
export function handleMemoryEditKeydown(
  state: MemoryEditState,
  event: MemoryEditKeyEvent,
): MemoryEditKeyOutcome {
  if (state.editingId === null) {
    return { handled: false };
  }
  if (isMemoryEditImeEvent(event)) {
    return { handled: false };
  }
  const editingId = state.editingId;
  if (event.key === "Escape") {
    return { handled: true, action: "cancel", editedId: editingId, nextState: cancelMemoryEdit(state) };
  }
  if (event.key === "Enter") {
    return { handled: true, action: "commit", editedId: editingId, result: commitMemoryEdit(state) };
  }
  return { handled: false };
}
