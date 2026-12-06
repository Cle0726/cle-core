// Pure state for "open a child session in the right rail, return to the
// parent without reload": remembers each parent session's scroll position
// and focused element key so re-selecting the parent restores exactly
// where the user left it. No DOM, no gateway access.

export interface ReturnAnchor {
  readonly scrollTop: number;
  readonly focusKey: string | null;
}

export class ParentReturnGuard {
  private readonly anchors = new Map<string, ReturnAnchor>();

  /** Records where to resume `parentKey` the next time it is reselected. */
  record(parentKey: string, anchor: ReturnAnchor): void {
    this.anchors.set(parentKey, anchor);
  }

  /**
   * Returns the anchor saved for `parentKey`, or `null` if none was ever
   * recorded. Does not clear the anchor: re-selecting the same parent
   * again without navigating away in between should still land on the
   * same spot.
   */
  peek(parentKey: string): ReturnAnchor | null {
    return this.anchors.get(parentKey) ?? null;
  }

  /** Drops the anchor for `parentKey`, e.g. once that session itself closes. */
  clear(parentKey: string): void {
    this.anchors.delete(parentKey);
  }

  /** Drops every recorded anchor, e.g. on a full session-list resync. */
  clearAll(): void {
    this.anchors.clear();
  }
}
