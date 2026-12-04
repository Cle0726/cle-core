/**
 * Page-local singleton run-notify store.
 *
 * The selected store instance lives in this ES module, not on `window`, so no
 * new `window.__*` or `window.Pinkie.*` global is introduced. Chat panes feed
 * it through the native controller; AppSidebar reads it as a Lit property and
 * AppHost uses it for the document title.
 */

import { createRunNotifyStore, type RunNotifyStore } from "./run-notify-host.ts";

let activeStore: RunNotifyStore | null = null;

/** Returns the shared page-local store, creating it on first use. */
export function getRunNotifyStore(): RunNotifyStore {
  if (!activeStore) {
    activeStore = createRunNotifyStore();
  }
  return activeStore;
}
