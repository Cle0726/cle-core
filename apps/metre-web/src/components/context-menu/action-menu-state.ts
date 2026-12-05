// Pure message-/session-level action menu state machine: item visibility
// and dynamic disabling by runtime/lock/capability state (zero fake
// buttons), keyboard navigation (ArrowUp/Down skip disabled items,
// wrapping; Home/End jump to the first/last enabled item), Escape closes
// and returns focus to the anchor, and a double-Enter confirm gate for
// destructive items (delete). No DOM, no gateway access, no third-party
// brand names.

export interface ActionMenuItem {
  readonly id: string;
  readonly label: string;
  readonly disabled: boolean;
  /** True only for an irreversible action (session delete) that requires a second Enter to confirm. */
  readonly destructive?: boolean;
}

export interface ActionMenuState {
  /** Index into the item list of the currently highlighted item, or null when every item is disabled. */
  readonly activeIndex: number | null;
  /** Id of a destructive item awaiting a second Enter to confirm, or null. */
  readonly pendingConfirmId: string | null;
}

export const INITIAL_ACTION_MENU_STATE: ActionMenuState = { activeIndex: null, pendingConfirmId: null };

export function firstEnabledIndex(items: readonly ActionMenuItem[]): number | null {
  const index = items.findIndex((item) => !item.disabled);
  return index === -1 ? null : index;
}

export function lastEnabledIndex(items: readonly ActionMenuItem[]): number | null {
  for (const [index, item] of [...items.entries()].toReversed()) {
    if (!item.disabled) {
      return index;
    }
  }
  return null;
}

export type ActionMenuStepDirection = "next" | "previous";

/**
 * Resolves `ArrowDown` (next) / `ArrowUp` (previous) to the neighboring
 * *enabled* item index, skipping disabled items and wrapping at both ends.
 * Returns null when every item is disabled. When `currentIndex` is null
 * (menu just opened, or every item was disabled at open time), starts from
 * the first enabled item for "next" and the last enabled item for
 * "previous" so the very first arrow press lands somewhere sensible.
 */
export function stepActionMenuIndex(
  items: readonly ActionMenuItem[],
  currentIndex: number | null,
  direction: ActionMenuStepDirection,
): number | null {
  if (items.length === 0) {
    return null;
  }
  if (currentIndex === null) {
    return direction === "next" ? firstEnabledIndex(items) : lastEnabledIndex(items);
  }
  const delta = direction === "next" ? 1 : -1;
  const candidateIndexes = items.map(
    (_, step) => (currentIndex + delta * (step + 1) + items.length) % items.length,
  );
  for (const candidateIndex of candidateIndexes) {
    if (!items[candidateIndex]?.disabled) {
      return candidateIndex;
    }
  }
  return null;
}

export type ActionMenuJumpTarget = "home" | "end";

/** Resolves `Home` / `End` to the first / last enabled item index. */
export function jumpActionMenuIndex(
  items: readonly ActionMenuItem[],
  target: ActionMenuJumpTarget,
): number | null {
  return target === "home" ? firstEnabledIndex(items) : lastEnabledIndex(items);
}

/** Opens the menu with the first enabled item highlighted and no pending confirm. */
export function openActionMenu(items: readonly ActionMenuItem[]): ActionMenuState {
  return { activeIndex: firstEnabledIndex(items), pendingConfirmId: null };
}

export interface ActionMenuKeyEvent {
  readonly key: string;
}

export type ActionMenuKeyOutcome =
  | { readonly type: "navigate"; readonly nextState: ActionMenuState }
  | { readonly type: "close"; readonly nextState: ActionMenuState }
  | { readonly type: "activate"; readonly item: ActionMenuItem; readonly nextState: ActionMenuState }
  | { readonly type: "confirm-pending"; readonly item: ActionMenuItem; readonly nextState: ActionMenuState }
  | { readonly type: "ignored" };

/**
 * Arbitrates a keydown while the menu is open. `ArrowUp`/`ArrowDown` and
 * `Home`/`End` navigate (clearing any pending destructive confirm, since
 * moving away from the item being confirmed should not leave it armed).
 * `Escape` always closes and resets to the initial state, returning the
 * caller's responsibility to restore focus to the trigger/anchor (that is
 * `FocusManager`'s job, not this module's -- it only decides *that* a close
 * happened). `Enter` activates the active item -- unless it is marked
 * `destructive` and not yet pending confirm, in which case the first Enter
 * only arms `pendingConfirmId` and a second Enter on the same item is
 * required to actually activate it. Any other key, or Enter with no active
 * (disabled) item, is `ignored` so the caller lets the event fall through.
 */
export function handleActionMenuKeydown(
  items: readonly ActionMenuItem[],
  state: ActionMenuState,
  event: ActionMenuKeyEvent,
): ActionMenuKeyOutcome {
  if (event.key === "Escape") {
    return { type: "close", nextState: INITIAL_ACTION_MENU_STATE };
  }
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    const direction: ActionMenuStepDirection = event.key === "ArrowDown" ? "next" : "previous";
    const nextIndex = stepActionMenuIndex(items, state.activeIndex, direction);
    return { type: "navigate", nextState: { activeIndex: nextIndex, pendingConfirmId: null } };
  }
  if (event.key === "Home" || event.key === "End") {
    const target: ActionMenuJumpTarget = event.key === "Home" ? "home" : "end";
    const nextIndex = jumpActionMenuIndex(items, target);
    return { type: "navigate", nextState: { activeIndex: nextIndex, pendingConfirmId: null } };
  }
  if (event.key === "Enter") {
    if (state.activeIndex === null) {
      return { type: "ignored" };
    }
    const item = items[state.activeIndex];
    if (!item || item.disabled) {
      return { type: "ignored" };
    }
    if (item.destructive === true && state.pendingConfirmId !== item.id) {
      return {
        type: "confirm-pending",
        item,
        nextState: { activeIndex: state.activeIndex, pendingConfirmId: item.id },
      };
    }
    return { type: "activate", item, nextState: INITIAL_ACTION_MENU_STATE };
  }
  return { type: "ignored" };
}

/** Runtime/lock/capability context used to decide which message-menu items are enabled. */
export interface MessageMenuContext {
  /** Metre lock-gate is active -- every item must be disabled, never a fake-enabled button under a lock. */
  readonly isLocked: boolean;
  /** This turn's run is still in progress -- blocks regenerate. */
  readonly isRunning: boolean;
  readonly pinned: boolean;
  /** Whether the active engine adapter supports opening a side-by-side re-answer for this message. */
  readonly supportsSideBySide: boolean;
  /** Whether the active engine adapter supports regenerating this message. */
  readonly supportsRegenerate: boolean;
}

/**
 * Builds the message-level action menu: copy as Markdown, copy as plain
 * text, quote-reply, toggle pin (relabeled when already pinned), open
 * side-by-side, and regenerate. Every item is disabled while the lock gate
 * is active; side-by-side and regenerate are additionally gated on the
 * engine adapter's capability flags (no fake buttons for engines that
 * don't support them), and regenerate is also disabled while the turn is
 * still running. None of these items is ever `destructive`.
 */
export function buildMessageMenuItems(context: MessageMenuContext): readonly ActionMenuItem[] {
  const { isLocked, isRunning, pinned, supportsSideBySide, supportsRegenerate } = context;
  return [
    { id: "copy-markdown", label: "复制 Markdown", disabled: isLocked },
    { id: "copy-plain-text", label: "复制纯文本", disabled: isLocked },
    { id: "quote-reply", label: "引用回复", disabled: isLocked },
    { id: "toggle-pin", label: pinned ? "取消置顶" : "置顶", disabled: isLocked },
    { id: "side-by-side", label: "并排再答", disabled: isLocked || !supportsSideBySide },
    { id: "regenerate", label: "重新生成", disabled: isLocked || isRunning || !supportsRegenerate },
  ];
}

/** Runtime/lock/capability context used to decide which session-menu items are enabled. */
export interface SessionMenuContext {
  /** Metre lock-gate is active -- every item must be disabled. */
  readonly isLocked: boolean;
  /** The session has an active run -- blocks archive and delete (data in flight). */
  readonly isRunning: boolean;
  readonly pinned: boolean;
  readonly archived: boolean;
  /** Whether export is available for this session (e.g. transcript format support). */
  readonly supportsExport: boolean;
}

/**
 * Builds the session-level action menu: rename, toggle pin, toggle archive
 * (both relabeled by current state), export, and delete (the only
 * `destructive` item, requiring the double-Enter confirm gate in
 * `handleActionMenuKeydown`). Every item is disabled under the lock gate.
 * Archive and delete are additionally disabled while the session has an
 * active run, since archiving or deleting data still in flight would lose
 * it; rename, pin, and export stay available in that state. Export is
 * gated on `supportsExport` so an engine/session combination without
 * export support never shows an enabled button for it.
 */
export function buildSessionMenuItems(context: SessionMenuContext): readonly ActionMenuItem[] {
  const { isLocked, isRunning, pinned, archived, supportsExport } = context;
  return [
    { id: "rename", label: "重命名", disabled: isLocked },
    { id: "toggle-pin", label: pinned ? "取消置顶" : "置顶", disabled: isLocked },
    { id: "archive", label: archived ? "取消归档" : "归档", disabled: isLocked || isRunning },
    { id: "export", label: "导出", disabled: isLocked || !supportsExport },
    { id: "delete", label: "删除", disabled: isLocked || isRunning, destructive: true },
  ];
}
