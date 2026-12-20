// Single capture-phase keyboard dispatcher. Classifies a raw key event into
// a layer-agnostic action, picks the one active layer with the highest
// priority (1 wins), and asks only that layer to handle the action --
// "hit the first match, stop" (命中即止). Concrete per-layer behavior is
// wired up by consumers (PR-3/PR-4); this module only owns the arbitration
// order and the key -> action classification so exactly one
// `window.addEventListener('keydown')` ever exists for the app.
//
// `ShortcutKeyEvent` is a plain data shape rather than the DOM `KeyboardEvent`
// so the classifier stays pure and testable under Node (no DOM globals).

export type ShortcutLayerId =
  | "ime"
  | "lock-or-modal"
  | "overlay"
  | "workbench"
  | "inline-edit"
  | "assist"
  | "side-pane"
  | "workspace";

/** Priority order, highest first. "ime" and "workspace" are resolved implicitly. */
export const SHORTCUT_LAYER_PRIORITY: readonly ShortcutLayerId[] = [
  "ime",
  "lock-or-modal",
  "overlay",
  "workbench",
  "inline-edit",
  "assist",
  "side-pane",
  "workspace",
];

export type ShortcutAction =
  | "escape"
  | "submit"
  | "shortcut-help"
  | "toggle-sidebar"
  | "command-palette"
  | "new-session"
  | "find-in-thread"
  | "jump-session"
  | "cycle-session"
  | "none";

export interface ShortcutKeyEvent {
  readonly key: string;
  readonly metaKey: boolean;
  readonly ctrlKey: boolean;
  readonly shiftKey: boolean;
  readonly altKey?: boolean;
  readonly repeat?: boolean;
  readonly isComposing: boolean;
  readonly keyCode?: number;
  readonly code?: string;
  /** True when the event originates inside an input/textarea/select/contenteditable/ARIA textbox. */
  readonly isTypingTarget?: boolean;
  /** True when the event originates inside an embedded code editor or workbench pane. */
  readonly isEditorTarget?: boolean;
  /** A focused opt-in control handles its own Escape before the enclosing overlay. */
  readonly isLocalEscapeTarget?: boolean;
  /** True when an open modal dialog (`dialog[open]` / `[aria-modal="true"]`) is present. */
  readonly isModalOpen?: boolean;
}

const DIGIT_1_TO_9 = /^[1-9]$/;

/** True while an IME is composing text -- every layer must let these through untouched. */
export function isImeEvent(event: ShortcutKeyEvent): boolean {
  return event.isComposing || event.keyCode === 229;
}

/**
 * Maps a raw key combination to a layer-agnostic action. Returns "none" for
 * anything the router does not arbitrate (plain character input, etc.) so
 * callers know to let the event fall through untouched.
 */
export function classifyShortcutAction(event: ShortcutKeyEvent): ShortcutAction {
  if (isImeEvent(event)) {
    return "none";
  }
  const mod = event.metaKey || event.ctrlKey;
  if (event.key === "Escape") {
    return "escape";
  }
  if (event.key === "Enter") {
    return "submit";
  }
  if (event.key === "?" && !mod && !event.altKey) {
    if (event.repeat || event.isTypingTarget || event.isEditorTarget || event.isModalOpen) {
      return "none";
    }
    return "shortcut-help";
  }
  if (mod && event.key === "/") {
    return "shortcut-help";
  }
  if (mod && event.key.toLowerCase() === "b") {
    return "toggle-sidebar";
  }
  if (mod && event.key.toLowerCase() === "k") {
    return "command-palette";
  }
  if (mod && !event.shiftKey && !event.altKey && event.key.toLowerCase() === "n") {
    return "new-session";
  }
  if (
    mod &&
    !event.shiftKey &&
    !event.altKey &&
    (event.code === "KeyF" || event.key.toLowerCase() === "f")
  ) {
    if (event.isEditorTarget) {
      return "none";
    }
    return "find-in-thread";
  }
  if (mod && DIGIT_1_TO_9.test(event.key)) {
    return "jump-session";
  }
  if (event.ctrlKey && event.key === "Tab") {
    return "cycle-session";
  }
  return "none";
}

export interface ShortcutLayerDescriptor {
  readonly id: ShortcutLayerId;
  /** Whether this layer is currently "open" and should be considered for dispatch. */
  isActive(): boolean;
  /** Handle the action; return true if handled (stops further dispatch). */
  handle(action: ShortcutAction, event: ShortcutKeyEvent): boolean;
}

export class ShortcutRouter {
  private readonly layers = new Map<ShortcutLayerId, ShortcutLayerDescriptor>();

  /** Registers a layer's activity check and handler. Returns an unregister function. */
  registerLayer(descriptor: ShortcutLayerDescriptor): () => void {
    if (this.layers.has(descriptor.id)) {
      throw new Error(`shortcut layer already registered: ${descriptor.id}`);
    }
    this.layers.set(descriptor.id, descriptor);
    let registered = true;
    return () => {
      if (registered) {
        registered = false;
        this.layers.delete(descriptor.id);
      }
    };
  }

  isLayerRegistered(id: ShortcutLayerId): boolean {
    return this.layers.has(id);
  }

  /**
   * Resolves which single layer should receive this event, strictly by
   * priority 1 -> 8. "workspace" is the default when no other layer claims
   * to be active.
   */
  resolveActiveLayerId(event: ShortcutKeyEvent): ShortcutLayerId {
    if (isImeEvent(event)) {
      return "ime";
    }
    for (const id of SHORTCUT_LAYER_PRIORITY) {
      if (id === "ime" || id === "workspace") {
        continue;
      }
      const layer = this.layers.get(id);
      if (layer && layer.isActive()) {
        return id;
      }
    }
    return "workspace";
  }

  /**
   * Dispatches a key event to the single resolved layer. Returns true when
   * a registered layer handled the action (caller should preventDefault /
   * stopPropagation); false otherwise, including for IME composition and
   * for actions the router does not arbitrate.
   */
  dispatch(event: ShortcutKeyEvent): boolean {
    if (isImeEvent(event)) {
      return false;
    }
    const action = classifyShortcutAction(event);
    if (action === "none") {
      return false;
    }
    const layerId = this.resolveActiveLayerId(event);
    // Keep the higher-priority lock/modal layer intact. Only let an owning
    // control receive Escape before the ordinary enclosing overlay closes.
    if (action === "escape" && layerId === "overlay" && event.isLocalEscapeTarget === true) {
      return false;
    }
    const layer = this.layers.get(layerId);
    if (!layer) {
      return false;
    }
    // The first press can expose another overlay or the find bar before
    // keyup. Consume auto-repeat without dismissing the newly exposed UI.
    if (action === "escape" && event.repeat && (layerId === "overlay" || layerId === "assist")) {
      return true;
    }
    return layer.handle(action, event);
  }
}
