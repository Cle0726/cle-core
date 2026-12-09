/**
 * K6: native wiring for super-pinkie `ui/injections/laolao-roundtable-entry.js`.
 *
 * The legacy script re-ran an idempotent `mount()` on a 1.5 s poll (paused in
 * Metre by laolao-quiet): keep the 灵感圆桌 link as the last child of the first
 * `.chat-workspace-rail`, drop it when there is no rail. Here the rail template
 * calls {@link scheduleWorkspaceRailEntriesSync} from a ref on its `<aside>`, so
 * the same mount runs after each rail render instead of on a timer. The link and
 * its CSS come unchanged from `lib/entry-routes` (#150).
 */
import { normalizeBasePath } from "../../app-route-paths.ts";
import { resolveControlUiBasePath } from "../../app/browser.ts";
import {
  ROUNDTABLE_ENTRY_ID,
  createRoundtableEntryStyleText,
  mountRoundtableEntry,
} from "../../lib/entry-routes/index.ts";

/** Shipped by super-pinkie `bundle.py` from `ui/assets/` into the control-ui root. */
export const ROUNDTABLE_ENTRY_ASSET = "laolao-roundtable-entry-v2-clean.png";
export const ROUNDTABLE_ENTRY_STYLE_ID = "pinkie-roundtable-entry-style";

const WORKSPACE_RAIL_SELECTOR = ".chat-workspace-rail";

/**
 * Runtime URL of a control-ui root asset (no Vite static import, the PNG is
 * not part of this repo). Matches the legacy `new URL(name, script.src)`.
 */
export function workspaceRailAssetPath(
  asset: string,
  pathname: string = typeof window === "undefined" ? "/" : window.location.pathname,
): string {
  const base = normalizeBasePath(resolveControlUiBasePath(pathname));
  return base ? `${base}/${asset}` : `/${asset}`;
}

function isMetreMode(doc: Document): boolean {
  return doc.documentElement.getAttribute("data-laolao-mode") === "metre";
}

function ensureRoundtableEntryStyle(doc: Document): void {
  if (doc.getElementById(ROUNDTABLE_ENTRY_STYLE_ID)) {
    return;
  }
  const style = doc.createElement("style");
  style.id = ROUNDTABLE_ENTRY_STYLE_ID;
  style.textContent = createRoundtableEntryStyleText();
  doc.head.append(style);
}

/** One pass of the legacy `mount()`. Metre has no roundtable entry. */
export function syncWorkspaceRailEntries(doc: Document = document): void {
  if (isMetreMode(doc)) {
    return;
  }
  const rail = doc.querySelector(WORKSPACE_RAIL_SELECTOR);
  if (!rail) {
    doc.getElementById(ROUNDTABLE_ENTRY_ID)?.remove();
    return;
  }
  ensureRoundtableEntryStyle(doc);
  mountRoundtableEntry(rail, workspaceRailAssetPath(ROUNDTABLE_ENTRY_ASSET));
}

let syncScheduled = false;

/**
 * Ref callback for the rail `<aside>`. Lit invokes refs while the new template
 * is still in a fragment, so the sync waits one microtask until it is in the
 * document; several calls in one render collapse into one pass.
 */
export function scheduleWorkspaceRailEntriesSync(): void {
  if (syncScheduled) {
    return;
  }
  syncScheduled = true;
  queueMicrotask(() => {
    syncScheduled = false;
    syncWorkspaceRailEntries();
  });
}
