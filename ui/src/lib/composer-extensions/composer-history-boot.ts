/**
 * K6 composer-history boot: mounts the native ArrowUp/ArrowDown history redraw
 * helper (`history.ts`, ported from super-pinkie `ui/injections/laolao-composer-history.js`).
 *
 * No window global is published (matching the legacy injection). Installing
 * more than once on the same document is a no-op via a module-private WeakSet;
 * coexisting with the legacy injection before it is removed is also safe because
 * `syncComposerHistory` only triggers Lit's idempotent `requestUpdate()`.
 */
import { mountComposerHistorySync, type ComposerHistorySyncHandle } from "./history.ts";

export type ComposerHistoryTarget = {
  document?: Document;
  addEventListener?: (
    type: string,
    listener: () => void,
    options?: AddEventListenerOptions,
  ) => void;
};

const installedDocs = new WeakSet<Document>();

/** Mounts now on `target.document`. Returns null without a DOM or if already mounted. */
export function startComposerHistory(
  target: ComposerHistoryTarget = globalThis as unknown as ComposerHistoryTarget,
): ComposerHistorySyncHandle | null {
  const doc = target.document;
  if (!doc || installedDocs.has(doc)) {
    return null;
  }
  installedDocs.add(doc);
  const raw = mountComposerHistorySync(doc);
  return {
    dispose: () => {
      installedDocs.delete(doc);
      raw.dispose();
    },
  };
}

/**
 * Boot entry. Decides immediately when `readyState === "complete"`, otherwise
 * waits for DOMContentLoaded (with window `load` as fallback).
 */
export function installComposerHistory(
  target: ComposerHistoryTarget = globalThis as unknown as ComposerHistoryTarget,
): void {
  const doc = target.document;
  if (!doc) {
    return;
  }
  if (doc.readyState === "complete") {
    startComposerHistory(target);
    return;
  }
  const start = () => {
    startComposerHistory(target);
  };
  doc.addEventListener("DOMContentLoaded", start, { once: true });
  target.addEventListener?.("load", start, { once: true });
}
