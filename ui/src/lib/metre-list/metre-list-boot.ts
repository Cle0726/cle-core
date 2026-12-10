/**
 * K6 metre-list boot: wires the already-migrated `createMetreList()` (#223,
 * ./metre-list.ts) into the running app instead of adding a second
 * implementation.
 *
 * The only caller of this decoration is the session-list renderer, which
 * today is still the legacy `laolao-session-list.js` injection: after every
 * Metre redraw it calls `window.PinkieMetreList?.decorate(groups, rows, api)`.
 * So, like `installSessionListBridge()` (K6-2d) does for
 * `window.PinkieSessionList`, this installs the native object under that
 * existing legacy bridge name, with the injection's exact public shape
 * (`decorate`, `relTime`, `refresh`, frozen). It never overwrites a value
 * that is already there (the legacy injection loaded first): then it does
 * nothing at all. When it is installed first, the legacy file's own
 * `if (window.PinkieMetreList) return;` guard makes it yield.
 *
 * Everything the injection read from other globals is read lazily, on every
 * call, never written: `PinkieSessionList.sessionStatus / beginRename /
 * invalidate`, `PinkieMetreWorktree.mark`, `Pinkie.metrePeek.mark`. The two
 * listeners (`pinkie:run-view`, `visibilitychange`) and the one-shot
 * `invalidate()` kick in Metre mode come from the controller's `attach()`,
 * called once here, as the injection did at load. No timers, no observers.
 */
import { createMetreList, type MetreListApi, type RowLike } from "./metre-list.ts";

/** Public shape of the legacy `window.PinkieMetreList` bridge. */
export type PinkieMetreListBridge = Readonly<
  Pick<MetreListApi, "decorate" | "relTime" | "refresh">
>;

type Fn = (...args: never[]) => unknown;

function member(owner: unknown, name: string): Fn | null {
  if (!owner || (typeof owner !== "object" && typeof owner !== "function")) {
    return null;
  }
  const value = (owner as Record<string, unknown>)[name];
  return typeof value === "function" ? (value as Fn) : null;
}

function call(owner: unknown, name: string, ...args: unknown[]): unknown {
  const fn = member(owner, name);
  return fn ? (fn as (...a: unknown[]) => unknown).apply(owner, args) : undefined;
}

/**
 * Installs the native bridge on `win.PinkieMetreList` and attaches its
 * listeners. Returns the bridge, or `null` when a value was already present
 * (legacy injection or anyone else) and nothing was done.
 */
export function installMetreList(
  win: Window = window,
  doc: Document = win.document,
): PinkieMetreListBridge | null {
  const target = win as unknown as Record<string, unknown>;
  if (Object.hasOwn(target, "PinkieMetreList")) {
    return null;
  }
  const sessionList = (): unknown => target.PinkieSessionList;
  const list = createMetreList({
    doc,
    win,
    sessionStatus: (s: RowLike) => {
      const state = call(sessionList(), "sessionStatus", s);
      return typeof state === "string" ? state : "";
    },
    beginRename: (key: string) => {
      call(sessionList(), "beginRename", key);
    },
    markWorktree: (groups: Element) => {
      call(target.PinkieMetreWorktree, "mark", groups);
    },
    markPeek: (groups: Element, byKey: Map<string, RowLike>) => {
      const pinkie = target.Pinkie as Record<string, unknown> | undefined;
      call(pinkie?.metrePeek, "mark", groups, byKey);
    },
    invalidate: () => {
      call(sessionList(), "invalidate");
    },
  });
  const bridge: PinkieMetreListBridge = Object.freeze({
    decorate: list.decorate,
    relTime: list.relTime,
    refresh: list.refresh,
  });
  Object.defineProperty(target, "PinkieMetreList", {
    value: bridge,
    writable: false,
    enumerable: true,
    configurable: false,
  });
  list.attach();
  return bridge;
}
