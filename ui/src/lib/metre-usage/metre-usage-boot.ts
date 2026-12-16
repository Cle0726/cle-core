/**
 * K6 metre-usage boot: installs the Metre sidebar「用量」entry and the usage-page
 * copy polish (./usage-nav.ts over the already-migrated ./metre-usage.ts) in
 * place of laolao-metre-usage.js.
 *
 * Publishes `Pinkie.metreUsage` with the injection's shape minus
 * `guardUsagePage` (`ROUTE`, `ensure`, `openUsage`, `onUsage`) plus `dispose()`.
 * The guard is now native: usage-page.ts normalizes `usageResult` itself, in
 * every mode, so there is no prototype patch. Page styles live in
 * `styles/boot/815-metre-usage.css`.
 *
 * Refreshes hang off the same hooks as the injection: `laolao:sessions-changed`
 * and `popstate` (deferred one tick, as it did), `laolao:modechange`, and the
 * shared `Pinkie.domWatch.poll(ensure, 1500)`; read at install, or once on
 * DOMContentLoaded when domWatch is not there yet. No timers or observers of
 * its own, no new `window.__*` global.
 *
 * Inert when `Pinkie.metreUsage` is already there. the N21 boot runs before the
 * injection (a `defer` script after the app module), whose own
 * `if (ns.metreUsage) return;` makes it yield to this one.
 */
import { ROUTE, createMetreUsageNav } from "./usage-nav.ts";

/** Public shape of `Pinkie.metreUsage`. */
export type MetreUsageBridge = Readonly<{
  ROUTE: string;
  ensure: () => void;
  openUsage: () => "navigate" | "history";
  onUsage: () => boolean;
  dispose: () => void;
}>;

type AnyRecord = Record<string, unknown>;
type PollFn = (handler: () => void, ms: number) => { stop?: () => void } | undefined;

export const POLL_MS = 1500;

export function installMetreUsage(win: Window = window): MetreUsageBridge | null {
  const target = win as unknown as AnyRecord;
  const doc = win.document;
  const existing = target.Pinkie;
  if (!doc || (existing != null && typeof existing !== "object")) {
    return null;
  }
  if (existing && Object.hasOwn(existing, "metreUsage")) {
    return null;
  }
  const pinkie = (existing as AnyRecord | undefined) ?? {};
  if (pinkie !== existing) {
    target.Pinkie = pinkie;
  }

  const nav = createMetreUsageNav(doc, win);
  let disposed = false;
  const ensure = (): void => {
    if (!disposed) {
      nav.ensure();
    }
  };
  const later = (): void => {
    win.setTimeout(ensure, 0);
  };
  let pollHandle: { stop?: () => void } | undefined;
  const startPoll = (): boolean => {
    const domWatch = (target.Pinkie as AnyRecord | undefined)?.domWatch as AnyRecord | undefined;
    const poll = domWatch?.poll;
    if (typeof poll !== "function") {
      return false;
    }
    pollHandle = (poll as PollFn).call(domWatch, ensure, POLL_MS);
    return true;
  };
  const onReady = (): void => {
    if (!disposed && !pollHandle) {
      startPoll();
      ensure();
    }
  };

  win.addEventListener("laolao:sessions-changed", later);
  win.addEventListener("laolao:modechange", ensure);
  win.addEventListener("popstate", later);
  if (!startPoll() && doc.readyState === "loading") {
    doc.addEventListener("DOMContentLoaded", onReady, { once: true });
  }
  ensure();

  const bridge: MetreUsageBridge = Object.freeze({
    ROUTE,
    ensure,
    openUsage: nav.openUsage,
    onUsage: nav.onUsage,
    dispose: () => {
      disposed = true;
      win.removeEventListener("laolao:sessions-changed", later);
      win.removeEventListener("laolao:modechange", ensure);
      win.removeEventListener("popstate", later);
      doc.removeEventListener("DOMContentLoaded", onReady);
      pollHandle?.stop?.();
      pollHandle = undefined;
      if (pinkie.metreUsage === bridge) {
        delete pinkie.metreUsage;
      }
    },
  });
  pinkie.metreUsage = bridge;
  return bridge;
}
