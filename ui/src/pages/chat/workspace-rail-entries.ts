/**
 * K6: native wiring for super-pinkie `ui/injections/laolao-party-entry.js` and
 * `laolao-roundtable-entry.js`.
 *
 * Each legacy script re-ran an idempotent `mount()` on a 1.5 s poll (paused in
 * Metre by laolao-quiet): keep its launcher link as a child of the first
 * `.chat-workspace-rail`, drop it when there is no rail. Here the rail template
 * calls {@link scheduleWorkspaceRailEntriesSync} from a ref on its `<aside>`, so
 * the same mounts run after each rail render instead of on a timer. Links and
 * CSS come unchanged from `lib/entry-routes` (#150). The entry mounts follow
 * the legacy rail ranks: browser, party, roundtable, power, regardless of
 * which entry mounts first.
 */
import { normalizeBasePath } from "../../app-route-paths.ts";
import { resolveControlUiBasePath } from "../../app/browser.ts";
import {
  PARTY_ENTRY_ID,
  ROUNDTABLE_ENTRY_ID,
  createPartyEntryStyleText,
  createRoundtableEntryStyleText,
  mountPartyEntry,
  mountRoundtableEntry,
} from "../../lib/entry-routes/index.ts";

/** Shipped by super-pinkie `bundle.py` from `ui/assets/` into the control-ui root. */
export const PARTY_ENTRY_ASSET = "laolao-party-avatar-v1.png";
export const PARTY_ENTRY_STYLE_ID = "pinkie-party-entry-style";
export const ROUNDTABLE_ENTRY_ASSET = "laolao-roundtable-entry-v2-clean.png";
export const ROUNDTABLE_ENTRY_STYLE_ID = "pinkie-roundtable-entry-style";

const WORKSPACE_RAIL_SELECTOR = ".chat-workspace-rail";

type WorkspaceRailEntry = {
  id: string;
  styleId: string;
  asset: string;
  styleText: () => string;
  mount: (rail: Element, assetURL: string) => HTMLButtonElement;
};

const WORKSPACE_RAIL_ENTRIES: readonly WorkspaceRailEntry[] = [
  {
    id: PARTY_ENTRY_ID,
    styleId: PARTY_ENTRY_STYLE_ID,
    asset: PARTY_ENTRY_ASSET,
    styleText: createPartyEntryStyleText,
    mount: mountPartyEntry,
  },
  {
    id: ROUNDTABLE_ENTRY_ID,
    styleId: ROUNDTABLE_ENTRY_STYLE_ID,
    asset: ROUNDTABLE_ENTRY_ASSET,
    styleText: createRoundtableEntryStyleText,
    mount: mountRoundtableEntry,
  },
];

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

function ensureEntryStyle(doc: Document, entry: WorkspaceRailEntry): void {
  if (doc.getElementById(entry.styleId)) {
    return;
  }
  const style = doc.createElement("style");
  style.id = entry.styleId;
  style.textContent = entry.styleText();
  doc.head.append(style);
}

/** One pass of each legacy `mount()`. Metre has no party / roundtable entry. */
export function syncWorkspaceRailEntries(doc: Document = document): void {
  if (isMetreMode(doc)) {
    // Metre hides the rail, so a link mounted before the switch would stay
    // connected. Detach every node here (a stale pass could have left more
    // than one); the next Pinkie pass mounts a fresh node.
    for (const entry of WORKSPACE_RAIL_ENTRIES) {
      for (const node of doc.querySelectorAll(`#${entry.id}`)) {
        node.remove();
      }
    }
    return;
  }
  const rail = doc.querySelector(WORKSPACE_RAIL_SELECTOR);
  for (const entry of WORKSPACE_RAIL_ENTRIES) {
    if (!rail) {
      doc.getElementById(entry.id)?.remove();
      continue;
    }
    ensureEntryStyle(doc, entry);
    entry.mount(rail, workspaceRailAssetPath(entry.asset));
  }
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

/** The mode-switcher dispatches this on `window` after `data-laolao-mode` is set. */
export const WORKSPACE_RAIL_MODE_EVENT = "laolao:modechange";

/**
 * Runs the same sync pass on a mode switch. The rail refs only fire when the
 * rail itself re-renders, and a mode switch does not re-render the sidebar, so
 * without this the links mounted before the switch stay connected in Metre.
 * The pane calls this from its own lifecycle and unbind on cleanup.
 */
export function bindWorkspaceRailEntriesModeSync(win: Window = window): () => void {
  const onModeChange = () => {
    // Entering Metre owns the rail immediately. A second mode presentation in
    // the same turn must not coalesce away the detach of the previous nodes.
    // Mounts still wait for the rail ref's microtask on the way back.
    if (isMetreMode(win.document)) {
      syncWorkspaceRailEntries(win.document);
      return;
    }
    scheduleWorkspaceRailEntriesSync();
  };
  win.addEventListener(WORKSPACE_RAIL_MODE_EVENT, onModeChange);
  return () => {
    win.removeEventListener(WORKSPACE_RAIL_MODE_EVENT, onModeChange);
  };
}
