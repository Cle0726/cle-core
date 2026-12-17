// Assist-layer lifecycle & ShortcutRouter coordinator for <metre-find-bar>
// (K8-3 §3.4 B priority 6: "assist").
//
// Keeps open/close state, Escape dismissal, focus restoration, and repeat
// Ctrl/Cmd+F refocus outside metre-app.ts so the shell stays thin while kx3
// refactors it. Non-Escape global workspace shortcuts (sidebar, palette,
// session jump/cycle, new session, shortcut help) still pass through via
// `onFallbackAction` while the find bar is open.

import { deepActiveElement } from "../../a11y/keyboard-guard.js";
import type {
  ShortcutAction,
  ShortcutKeyEvent,
  ShortcutLayerId,
  ShortcutRouter,
} from "../../a11y/shortcut-router.js";

const ASSIST_LAYER_ID: ShortcutLayerId = "assist";

export interface ThreadFindControllerOptions {
  readonly router: ShortcutRouter;
  readonly onOpenChange: (open: boolean) => void;
  /** Called when Ctrl/Cmd+F is pressed while the find bar is already open. */
  readonly onRefocus?: () => void;
  /** Delegates non-find workspace shortcuts while the assist layer is active. */
  readonly onFallbackAction?: (action: ShortcutAction, event: ShortcutKeyEvent) => boolean;
  /** Injectable active-element lookup for focus return; defaults to deepActiveElement(). */
  readonly getActiveElement?: () => Element | null;
}

export class ThreadFindController {
  private readonly router: ShortcutRouter;
  private readonly onOpenChange: (open: boolean) => void;
  private readonly onRefocus: () => void;
  private readonly onFallbackAction: ((action: ShortcutAction, event: ShortcutKeyEvent) => boolean) | null;
  private readonly getActiveElement: () => Element | null;

  private openState = false;
  private returnFocusEl: Element | null = null;
  private unregisterLayer: (() => void) | null = null;

  constructor(options: ThreadFindControllerOptions) {
    this.router = options.router;
    this.onOpenChange = options.onOpenChange;
    this.onRefocus = options.onRefocus ?? (() => {});
    this.onFallbackAction = options.onFallbackAction ?? null;
    this.getActiveElement = options.getActiveElement ?? (() => deepActiveElement());
  }

  get isOpen(): boolean {
    return this.openState;
  }

  /** Registers the "assist" ShortcutRouter layer. Idempotent. */
  connect(): void {
    if (this.unregisterLayer) {
      return;
    }
    this.unregisterLayer = this.router.registerLayer({
      id: ASSIST_LAYER_ID,
      isActive: () => this.openState,
      handle: (action, event) => this.handleAction(action, event),
    });
  }

  /** Closes without moving focus and unregisters the router layer. */
  disconnect(): void {
    this.close(false);
    this.unregisterLayer?.();
    this.unregisterLayer = null;
  }

  /** Opens the find bar (capturing focus anchor) or refocuses/selects it if already open. */
  open(): void {
    if (this.openState) {
      this.onRefocus();
      return;
    }
    const active = this.getActiveElement();
    this.returnFocusEl = active && active.tagName.toLowerCase() !== "metre-find-bar" ? active : null;
    this.openState = true;
    this.onOpenChange(true);
  }

  /** Closes the find bar and optionally restores focus to the pre-open anchor element. */
  close(restoreFocus = true): boolean {
    if (!this.openState) {
      return false;
    }
    this.openState = false;
    this.onOpenChange(false);
    const back = this.returnFocusEl;
    this.returnFocusEl = null;
    if (restoreFocus && back && back.isConnected && typeof (back as HTMLElement).focus === "function") {
      // The find bar may have scrolled the timeline to a match far from its opener.
      (back as HTMLElement).focus({ preventScroll: true });
    }
    return true;
  }

  private handleAction(action: ShortcutAction, event: ShortcutKeyEvent): boolean {
    if (action === "escape") {
      return this.close(true);
    }
    if (action === "find-in-thread") {
      this.open();
      return true;
    }
    if (action === "submit") {
      return false;
    }
    return this.onFallbackAction ? this.onFallbackAction(action, event) : false;
  }
}
