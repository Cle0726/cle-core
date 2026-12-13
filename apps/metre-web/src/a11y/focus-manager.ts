// Focus-layer stack for overlays (popovers, menus, dialogs) that must give
// their focus back to a trigger element when dismissed. Pure bookkeeping:
// no DOM listeners, no global keydown handling -- ShortcutRouter decides
// *when* a layer should be dismissed (e.g. on Escape); FocusManager only
// tracks *what* is open and *where* focus goes back to (#842).

export interface FocusLayer {
  readonly id: string;
  readonly anchorEl: HTMLElement | null;
  readonly onDismiss: () => void;
}

export interface FocusLayerHandle {
  readonly id: string;
  dismiss(): void;
}

export class FocusManager {
  private readonly stack: { layer: FocusLayer }[] = [];

  /** Opens a new top-most focus layer and returns a handle to dismiss it. */
  pushLayer(layer: FocusLayer): FocusLayerHandle {
    if (this.stack.some((existing) => existing.layer.id === layer.id)) {
      throw new Error(`focus layer already open: ${layer.id}`);
    }
    // Reopening may reuse both the ID and the descriptor object.
    const entry = { layer };
    this.stack.push(entry);
    return {
      id: layer.id,
      dismiss: () => {
        if (this.stack.includes(entry)) {
          this.dismissLayer(layer.id);
        }
      },
    };
  }

  /** Dismisses the top-most layer, if any. Returns false when the stack is empty. */
  popTopLayer(): boolean {
    const top = this.stack[this.stack.length - 1];
    if (!top) {
      return false;
    }
    return this.dismissLayer(top.layer.id);
  }

  /** Dismisses a specific layer by id, wherever it sits in the stack. */
  dismissLayer(id: string): boolean {
    const index = this.stack.findIndex(({ layer }) => layer.id === id);
    if (index === -1) {
      return false;
    }
    const removed = this.stack.splice(index, 1)[0];
    if (!removed) {
      return false;
    }
    removed.layer.onDismiss();
    this.restoreFocus(removed.layer.anchorEl);
    return true;
  }

  /** Dismisses every open layer, top to bottom, restoring each anchor in turn. */
  dismissAll(): void {
    while (this.popTopLayer()) {
      // intentionally empty: popTopLayer performs the dismissal side effects
    }
  }

  hasLayer(id: string): boolean {
    return this.stack.some(({ layer }) => layer.id === id);
  }

  get depth(): number {
    return this.stack.length;
  }

  get topLayerId(): string | null {
    const top = this.stack[this.stack.length - 1];
    return top ? top.layer.id : null;
  }

  private restoreFocus(anchorEl: HTMLElement | null): void {
    if (anchorEl && typeof anchorEl.focus === "function") {
      anchorEl.focus();
    }
  }
}
