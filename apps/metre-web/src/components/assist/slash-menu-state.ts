// Slash-command menu state machine (K8-3-FRONTEND-DESIGN.md §3.4 row 6
// 「对话辅助层」, §3.4-B 优先级 6 「assist」层).
//
// Pure: filtering, keyboard navigation, and open/close transitions are all
// plain data in -> data out. No DOM, no ShortcutRouter dependency -- a
// thin Lit host composes this with ShortcutRouter's "assist" layer
// (isActive() reflects `state.isOpen`; handle() calls back into this
// module's reducer) and IME/Escape are already filtered upstream by the
// router, matching the layer-6 contract: Escape closes only the top-most
// assist element, Enter/select picks the highlighted command.

export interface SlashCommand {
  readonly id: string;
  readonly label: string;
  readonly hint?: string;
}

export interface SlashMenuState {
  readonly isOpen: boolean;
  readonly query: string;
  readonly highlightedIndex: number;
}

export const CLOSED_SLASH_MENU_STATE: SlashMenuState = Object.freeze({
  isOpen: false,
  query: "",
  highlightedIndex: 0,
});

/** Opens the menu with an empty query and the first command highlighted. */
export function openSlashMenu(): SlashMenuState {
  return { isOpen: true, query: "", highlightedIndex: 0 };
}

/** Closes the menu, discarding the in-progress query and selection. */
export function closeSlashMenu(): SlashMenuState {
  return CLOSED_SLASH_MENU_STATE;
}

/**
 * Filters commands by the current query. Matches when every space-separated
 * query token is a case-insensitive substring of the command's id, label,
 * or hint -- order-independent, so "commit git" matches a command labeled
 * "git commit". An empty query matches everything, preserving caller order.
 */
export function filterSlashCommands(
  commands: readonly SlashCommand[],
  query: string,
): readonly SlashCommand[] {
  const tokens = query.trim().toLowerCase().split(/\s+/).filter((token) => token.length > 0);
  if (tokens.length === 0) {
    return commands;
  }
  return commands.filter((command) => {
    const haystack = `${command.id} ${command.label} ${command.hint ?? ""}`.toLowerCase();
    return tokens.every((token) => haystack.includes(token));
  });
}

/** Updates the query and resets the highlight to the first (new) match. */
export function setSlashMenuQuery(state: SlashMenuState, query: string): SlashMenuState {
  if (!state.isOpen) {
    return state;
  }
  return { ...state, query, highlightedIndex: 0 };
}

export type SlashMenuMoveDirection = "next" | "previous";

/**
 * Moves the highlight by one visible match, wrapping around both ends.
 * `visibleCount` is the length of the caller's already-filtered list
 * (see `filterSlashCommands`) -- this function has no knowledge of the
 * command set itself, only how many rows are currently selectable.
 */
export function moveSlashMenuHighlight(
  state: SlashMenuState,
  direction: SlashMenuMoveDirection,
  visibleCount: number,
): SlashMenuState {
  if (!state.isOpen || visibleCount <= 0) {
    return state;
  }
  const delta = direction === "next" ? 1 : -1;
  // Start from the same visible row that Enter would submit after a list shrink.
  const currentIndex = Math.min(state.highlightedIndex, visibleCount - 1);
  const nextIndex = (currentIndex + delta + visibleCount) % visibleCount;
  return { ...state, highlightedIndex: nextIndex };
}

/**
 * Resolves the command the menu would submit right now, given the caller's
 * filtered list. Returns null when the menu is closed or nothing matches
 * (e.g. the query filtered every command out) -- callers must not submit
 * in that case.
 */
export function resolveHighlightedSlashCommand(
  state: SlashMenuState,
  visibleCommands: readonly SlashCommand[],
): SlashCommand | null {
  if (!state.isOpen || visibleCommands.length === 0) {
    return null;
  }
  const clampedIndex = Math.min(state.highlightedIndex, visibleCommands.length - 1);
  return visibleCommands[clampedIndex] ?? null;
}
