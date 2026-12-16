// Opens/closes the engine menu through the shared FocusManager, implementing
// the #842 contract: Escape (dispatched upstream by ShortcutRouter, which
// calls FocusManager.popTopLayer()/dismissLayer()) closes only this menu and
// returns focus to the triggering anchor without falling through to any
// other layer; a dynamic anchor chip that gets repainted while the menu is
// open (rebindAnchor) keeps the menu open and keeps focus restoration
// pointed at the live element, never the stale one captured at open() time.

import type { FocusManager } from "../../a11y/focus-manager.js";

/**
 * Describes the trigger the menu was opened from. `resolve` is called lazily
 * at dismiss time (not captured eagerly) so a chip repaint between open and
 * close is reflected in where focus lands -- `resolve` must return the DOM
 * node currently backing `key`, or null if it has been removed.
 */
export interface EngineMenuAnchor {
  readonly key: string;
  resolve(): HTMLElement | null;
}

export interface EngineMenuControllerOptions {
  readonly focusManager: FocusManager;
  /** Called whenever the menu closes, whether via close() or an external dismissal. */
  readonly onClose: () => void;
}

const FOCUS_LAYER_ID = "engine-menu";

export class EngineMenuController {
  private readonly focusManager: FocusManager;
  private readonly onCloseCallback: () => void;
  private anchor: EngineMenuAnchor | null = null;

  constructor(options: EngineMenuControllerOptions) {
    this.focusManager = options.focusManager;
    this.onCloseCallback = options.onClose;
  }

  get isOpen(): boolean {
    return this.anchor !== null;
  }

  get anchorKey(): string | null {
    return this.anchor ? this.anchor.key : null;
  }

  /** Opens the menu anchored to the given trigger. No-op if already open. */
  open(anchor: EngineMenuAnchor): void {
    if (this.isOpen || this.focusManager.hasLayer(FOCUS_LAYER_ID)) {
      return;
    }
    this.anchor = anchor;
    this.focusManager.pushLayer({
      id: FOCUS_LAYER_ID,
      anchorEl: null,
      onDismiss: () => this.handleDismissed(),
    });
  }

  /**
   * Closes the menu via the focus-layer stack, which resolves the anchor at
   * dismiss time and restores focus there. Returns false when not open.
   */
  close(): boolean {
    if (!this.isOpen) {
      return false;
    }
    return this.focusManager.dismissLayer(FOCUS_LAYER_ID);
  }

  /**
   * Rebinds the open menu to a new anchor (e.g. after the anchoring chip was
   * repainted with a new DOM node) without closing the menu or firing
   * onClose. No-op when the menu is not currently open.
   */
  rebindAnchor(anchor: EngineMenuAnchor): void {
    if (!this.isOpen) {
      return;
    }
    this.anchor = anchor;
  }

  private handleDismissed(): void {
    const anchor = this.anchor;
    this.anchor = null;
    if (anchor) {
      const el = anchor.resolve();
      if (el && typeof el.focus === "function") {
        el.focus();
      }
    }
    this.onCloseCallback();
  }
}
