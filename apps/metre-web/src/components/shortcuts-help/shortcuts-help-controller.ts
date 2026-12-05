// Open/close + keyboard-arbitration controller for the "?" / Ctrl+/ shortcuts-help
// popup (K8-3-FRONTEND-DESIGN.md §3.4, rows 7-8: the shortcuts-help overlay can be
// invoked from any other layer and always wins arbitration over it while open).
// Registers itself as the ShortcutRouter "overlay" layer (priority 3 -- above
// workbench/inline-edit/assist/side-pane/workspace, below lock-or-modal and ime)
// so Escape and a repeated "?"/Ctrl+/ always close *this* popup first rather than
// whatever layer sits underneath it, and pushes a FocusManager layer so focus
// returns to the element that opened it (#842).
//
// Scope note: wiring every *other* layer's handle() to recognize the
// "shortcut-help" action and delegate to open()/toggle() here is each of those
// layers' own responsibility -- same convention as metre-offline-banner.ts's
// scope note about not being wired into metre-app.ts yet. That lands with those
// layers' own PRs, not this one.

import type { FocusLayerHandle, FocusManager } from "../../a11y/focus-manager.js";
import type { ShortcutAction, ShortcutLayerId, ShortcutRouter } from "../../a11y/shortcut-router.js";

const LAYER_ID: ShortcutLayerId = "overlay";
const FOCUS_LAYER_ID = "shortcuts-help";

export interface ShortcutsHelpControllerOptions {
  readonly router: ShortcutRouter;
  readonly focusManager: FocusManager;
  /** Called whenever open/closed state changes, so the host component can re-render. */
  readonly onOpenChange?: (open: boolean) => void;
}

export class ShortcutsHelpController {
  private readonly router: ShortcutRouter;
  private readonly focusManager: FocusManager;
  private readonly onOpenChange: (open: boolean) => void;
  private anchorEl: HTMLElement | null = null;
  private unregisterLayer: (() => void) | null = null;
  private focusHandle: FocusLayerHandle | null = null;
  private openState = false;

  constructor(options: ShortcutsHelpControllerOptions) {
    this.router = options.router;
    this.focusManager = options.focusManager;
    this.onOpenChange = options.onOpenChange ?? (() => {});
  }

  get isOpen(): boolean {
    return this.openState;
  }

  /** Sets (or clears) the element focus returns to when the popup is dismissed. */
  setAnchor(anchorEl: HTMLElement | null): void {
    this.anchorEl = anchorEl;
  }

  /** Registers this popup as the router's "overlay" layer. Call once on connect. */
  connect(): void {
    if (this.unregisterLayer) {
      return;
    }
    this.unregisterLayer = this.router.registerLayer({
      id: LAYER_ID,
      isActive: () => this.openState,
      handle: (action) => this.handleAction(action),
    });
  }

  /** Closes the popup (if open) and unregisters the layer. Call on disconnect. */
  disconnect(): void {
    this.close();
    this.unregisterLayer?.();
    this.unregisterLayer = null;
  }

  open(): void {
    if (this.openState) {
      return;
    }
    this.openState = true;
    this.focusHandle = this.focusManager.pushLayer({
      id: FOCUS_LAYER_ID,
      anchorEl: this.anchorEl,
      onDismiss: () => this.setClosed(),
    });
    this.onOpenChange(true);
  }

  close(): void {
    if (!this.openState) {
      return;
    }
    // Triggers onDismiss above, which calls setClosed().
    this.focusHandle?.dismiss();
  }

  toggle(): void {
    if (this.openState) {
      this.close();
    } else {
      this.open();
    }
  }

  private setClosed(): void {
    this.openState = false;
    this.focusHandle = null;
    this.onOpenChange(false);
  }

  private handleAction(action: ShortcutAction): boolean {
    if (action === "escape" || action === "shortcut-help") {
      // Either key closes the popup while it is the active layer; "shortcut-help"
      // reads as "toggle" everywhere else, but this layer is only ever active
      // while open, so here it is always a close.
      this.close();
      return true;
    }
    return false;
  }
}
