/**
 * K6 metre-peek boot: installs the Metre sidebar hover preview card
 * (./peek-card.ts over the already-migrated ./peek.ts) in place of the legacy
 * laolao-metre-peek.js injection.
 *
 * Publishes `Pinkie.metrePeek` with the injection's public shape
 * (`mark`, `hide`, `info`, `DELAY`, `open`) plus `dispose()`. The only caller
 * of `mark(groups, byKey)` is the session-list decoration (laolao-metre-list.js
 * or, with cle-core#498, metre-list-boot.ts), which reads `Pinkie.metrePeek`
 * on every call, so nothing else needs rewiring.
 *
 * Inert when `Pinkie.metrePeek` is already there (the legacy injection loaded
 * first). The injection is a `defer` script after the app module in the head
 * fragment, and its own `if (ns.metrePeek) return;` guard makes it yield when
 * this ran first. `PinkieMetreList.relTime` and `PinkieSessionList.sessionStatus`
 * are read lazily on each card, never written. Only the existing Pinkie namespace is used.
 */
import {
  DELAY,
  createMetrePeek,
  type MetrePeekApi,
  type PeekInfo,
  type PeekRow,
} from "./peek-card.ts";

/** Public shape of `Pinkie.metrePeek`. */
export type MetrePeekBridge = Readonly<{
  mark: MetrePeekApi["mark"];
  hide: () => void;
  info: (row: Element) => PeekInfo | null;
  DELAY: number;
  readonly open: boolean;
  dispose: () => void;
}>;

type AnyRecord = Record<string, unknown>;

function callFn(owner: unknown, name: string, ...args: unknown[]): unknown {
  if (!owner || (typeof owner !== "object" && typeof owner !== "function")) {
    return undefined;
  }
  const fn = (owner as AnyRecord)[name];
  return typeof fn === "function"
    ? (fn as (...a: unknown[]) => unknown).apply(owner, args)
    : undefined;
}

export function installMetrePeek(win: Window = window): MetrePeekBridge | null {
  const target = win as unknown as AnyRecord;
  const existing = target.Pinkie;
  if (existing != null && typeof existing !== "object") {
    return null;
  }
  if (existing && Object.hasOwn(existing, "metrePeek")) {
    return null;
  }
  const peek = createMetrePeek({
    doc: win.document,
    win,
    relTime: (at: number) => {
      const v = callFn(target.PinkieMetreList, "relTime", at);
      return typeof v === "string" ? v : "";
    },
    sessionStatus: (s: PeekRow) => {
      const v = callFn(target.PinkieSessionList, "sessionStatus", s);
      return typeof v === "string" ? v : "";
    },
  });
  const pinkie = (existing as AnyRecord | undefined) ?? {};
  if (pinkie !== existing) {
    target.Pinkie = pinkie;
  }
  const bridge: MetrePeekBridge = Object.freeze({
    mark: peek.mark,
    hide: peek.hide,
    info: peek.info,
    DELAY,
    get open() {
      return peek.open;
    },
    dispose: () => {
      peek.dispose();
      if (pinkie.metrePeek === bridge) {
        delete pinkie.metrePeek;
      }
    },
  });
  Object.defineProperty(pinkie, "metrePeek", {
    value: bridge,
    enumerable: true,
    configurable: true,
  });
  peek.attach();
  return bridge;
}
