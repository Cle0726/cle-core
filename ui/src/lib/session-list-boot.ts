import {
  buildTree,
  dateGroup,
  dateLabel,
  nextSelection,
  recentPage,
  searchRanges,
  sessionStatus,
} from "./session-list-tree.ts";
/**
 * K6-2d session-list boot: non-destructively installs a native compat object
 * under the legacy `window.PinkieSessionList` reading bridge.
 *
 * Two real consumers in this repo (ui/src/lib/metre-list/metre-list.ts,
 * ui/src/lib/workbench/workbench.ts) and several more in the sibling
 * super-pinkie repo (ui/injections/laolao-metre-list.js,
 * ui/injections/laolao-sidebar.js, and super-pinkie/tests/*) read
 * `window.PinkieSessionList`. Today that object is defined by the legacy
 * `laolao-session-list.js` injection; this module gives cle-core's own
 * standalone build (no injections layered on top) a working native object
 * with the same shape, and never overwrites a real legacy value that loaded
 * first.
 *
 * Pure members (buildTree, recentPage, isBadTitle, sessionStatus, dateGroup,
 * dateLabel, searchRanges, nextSelection) are thin re-exports of the already
 * tested, DOM-free logic in ./session-list-tree.ts and ./session-titles.ts —
 * no new behavior, no duplication.
 *
 * DOM/gateway-coupled members (render, invalidate, chooseFolder,
 * viewChildren, handleLinkClick, beginRename) only make sense wired into
 * app-sidebar.ts's live Lit lifecycle and gateway client, which is a later
 * K6 block (the visual cutover). Implementing them here against nothing
 * would be untested dead code, so they are explicit, documented no-ops
 * until that patch wires them to a real implementation.
 */
import { isBadTitle } from "./session-titles.ts";

/** Shape of the legacy `window.PinkieSessionList` reading bridge. */
export type PinkieSessionListBridge = {
  render: (...args: unknown[]) => void;
  invalidate: (...args: unknown[]) => void;
  chooseFolder: (...args: unknown[]) => Promise<string | null>;
  isBadTitle: typeof isBadTitle;
  buildTree: typeof buildTree;
  recentPage: typeof recentPage;
  viewChildren: (...args: unknown[]) => void;
  sessionStatus: typeof sessionStatus;
  dateGroup: typeof dateGroup;
  dateLabel: typeof dateLabel;
  searchRanges: typeof searchRanges;
  nextSelection: typeof nextSelection;
  handleLinkClick: (...args: unknown[]) => boolean;
  beginRename: (...args: unknown[]) => void;
};

/**
 * Intentionally inert until the visual-cutover patch wires these to
 * app-sidebar.ts's real DOM/gateway. Not claimed as tested behavior.
 */
function notYetWired(): PinkieSessionListBridge {
  return {
    render: () => {},
    invalidate: () => {},
    chooseFolder: () => Promise.resolve(null),
    isBadTitle,
    buildTree,
    recentPage,
    viewChildren: () => {},
    sessionStatus,
    dateGroup,
    dateLabel,
    searchRanges,
    nextSelection,
    handleLinkClick: () => false,
    beginRename: () => {},
  };
}

/**
 * Returns true when the native bridge was installed, false when a foreign
 * `PinkieSessionList` value was already present.
 */
export function installSessionListBridge(
  target: Record<string, unknown> = globalThis as Record<string, unknown>,
): boolean {
  if (Object.hasOwn(target, "PinkieSessionList")) {
    return false;
  }
  Object.defineProperty(target, "PinkieSessionList", {
    value: Object.freeze(notYetWired()),
    writable: false,
    enumerable: true,
    configurable: false,
  });
  return true;
}
