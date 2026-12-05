/**
 * K6-15 native reading-view controller.
 *
 * Replaces the `laolao-reading-view.js` injection's DOM observer with state
 * driven directly from ChatPage's split layout. Only additional panes in the
 * same document are "reading views"; each independent mode document keeps its
 * own full UI. The primary pane and its draft survive pane replacement.
 *
 * Contract with `composer-persistence.ts`: that module reads
 * `window.__pinkieReadingViews.isReading(pane)`. We keep that exact read shape
 * as a non-destructive bridge installed ONLY when absent (i.e. when the legacy
 * injection is gone), using the already-existing `window.__pinkieReadingViews`
 * name rather than introducing a new global. It is never installed over the
 * legacy value.
 */

import {
  computeReadingSnapshot,
  carriedDraft,
  type ReadingSnapshot,
} from "./reading-view-helpers.ts";

export type ReadingPane = {
  id: string;
  state?: unknown;
  requestUpdate?: () => void;
  handleChatDraftChange?: (draft: string) => void;
};

export type ReadingViewSnapshotListener = (snapshot: ReadingSnapshot) => void;

export type ReadingViewControllerOptions = {
  getPanes: () => readonly ReadingPane[];
  onChange?: ReadingViewSnapshotListener;
  /** Install the legacy read bridge only when no value exists. */
  globalTarget?: Record<string, unknown>;
};

export type ReadingViewControllerApi = {
  refresh: () => ReadingSnapshot;
  isReading: (pane: Element | ReadingPane | null | undefined) => boolean;
  getSnapshot: () => ReadingSnapshot;
  dispose: () => void;
};

export const READING_BRIDGE_KEY = "__pinkieReadingViews";

export function createReadingViewController(
  options: ReadingViewControllerOptions,
): ReadingViewControllerApi {
  const getPanes = options.getPanes;
  const onChange = options.onChange;
  const globalTarget = options.globalTarget ?? (globalThis as unknown as Record<string, unknown>);
  let previousPrimary: string | null = null;
  let previousState: { sessionKey: string; chatMessage: string } | null = null;
  let snapshot: ReadingSnapshot = { primaryId: null, readingIds: [], ready: true };
  let disposed = false;

  // composer-persistence.ts hands us a real `openclaw-chat-pane` element whose
  // pane id lives in the `data-reading-id` attribute ChatPage renders (HTML
  // `id` is unset), so resolve from the attribute first, then the object shape.
  const paneIdOf = (pane: Element | ReadingPane): string => {
    const attributeId = (pane as Element).getAttribute?.("data-reading-id");
    if (typeof attributeId === "string" && attributeId) {
      return attributeId;
    }
    const objectId = (pane as ReadingPane).id;
    return typeof objectId === "string" ? objectId : "";
  };

  const isReading = (pane: Element | ReadingPane | null | undefined): boolean => {
    if (!pane) {
      return false;
    }
    const id = paneIdOf(pane);
    return Boolean(id) && snapshot.readingIds.includes(id);
  };

  const refresh = (): ReadingSnapshot => {
    if (disposed) {
      return snapshot;
    }
    const panes = getPanes();
    const next = computeReadingSnapshot(
      previousPrimary,
      panes.map((pane) => pane.id),
    );
    const nextPrimary = panes.find((pane) => pane.id === next.primaryId);

    // Preserve the outgoing primary's draft when a promotion replaces it.
    // Use the state captured on the previous refresh: the old pane object may
    // have been replaced or promoted by the time this refresh runs.
    const draft = carriedDraft(
      previousState,
      nextPrimary?.state as { sessionKey: string; chatMessage: string } | undefined,
    );
    if (draft !== null && nextPrimary) {
      nextPrimary.handleChatDraftChange?.(draft);
      nextPrimary.requestUpdate?.();
    }

    previousPrimary = next.primaryId;
    previousState =
      (nextPrimary?.state as { sessionKey: string; chatMessage: string } | undefined) ?? null;
    snapshot = next;
    onChange?.(next);
    return next;
  };

  // Non-destructive compatibility read bridge: the legacy name is already
  // written by laolao-reading-view.js while that injection is present.
  const existing = globalTarget[READING_BRIDGE_KEY];
  const owned = existing === undefined;
  if (owned) {
    Object.defineProperty(globalTarget, READING_BRIDGE_KEY, {
      value: Object.freeze({ isReading, refresh }),
      writable: false,
      enumerable: false,
      configurable: true,
    });
  }

  const dispose = (): void => {
    if (disposed) {
      return;
    }
    disposed = true;
    if (owned && globalTarget[READING_BRIDGE_KEY]) {
      delete globalTarget[READING_BRIDGE_KEY];
    }
  };

  return { refresh, isReading, getSnapshot: () => snapshot, dispose };
}
