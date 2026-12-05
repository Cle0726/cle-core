// K6-15 reading-view pure helpers. Migrated from super-pinkie
// `ui/injections/laolao-reading-view.js`. No DOM, no observers, no globals.

/** True only for additional panes in the same document; separate mode
 *  documents each keep their own full UI. */
export function isReadingPane(
  paneId: string,
  primaryId: string,
  paneIds: readonly string[],
): boolean {
  return paneIds.length > 1 && paneIds.includes(paneId) && paneId !== primaryId;
}

/** Choose a stable primary pane across pane replacement/promotion. */
export function resolvePrimaryPaneId(
  previousPrimary: string | null,
  paneIds: readonly string[],
): string | null {
  return previousPrimary && paneIds.includes(previousPrimary)
    ? previousPrimary
    : (paneIds[0] ?? null);
}

export type ReadingSnapshot = {
  primaryId: string | null;
  readingIds: string[];
  ready: boolean;
};

export function computeReadingSnapshot(
  previousPrimary: string | null,
  paneIds: readonly string[],
): ReadingSnapshot {
  const primaryId = resolvePrimaryPaneId(previousPrimary, paneIds);
  return {
    primaryId,
    readingIds: paneIds.filter((id) => isReadingPane(id, primaryId ?? "", paneIds)),
    ready: true,
  };
}

/**
 * When the primary pane is replaced by a promotion, preserve the previous
 * pane's draft onto the new primary of the same session.
 */
export function carriedDraft(
  previous: { sessionKey: string; chatMessage: string } | null | undefined,
  next: { sessionKey: string; chatMessage: string } | null | undefined,
): string | null {
  if (
    previous &&
    next &&
    previous.sessionKey === next.sessionKey &&
    typeof previous.chatMessage === "string" &&
    next.chatMessage !== previous.chatMessage
  ) {
    return previous.chatMessage;
  }
  return null;
}
