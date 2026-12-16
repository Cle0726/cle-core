/**
 * K6 metre-pr boot: native replacement for super-pinkie
 * `ui/injections/laolao-metre-pr.js` (the Metre「PR」page — 审查 / 跟进 / 合并 —
 * and its「PR」item on the workbench status bar).
 *
 * Wires the typed `createMetrePr` module to the real document / window and to
 * the host workbench the injection used (`window.__pinkieWorkbench`, read
 * lazily, never written). Publishes `Pinkie.metrePr` with the injection's
 * shape (`open, mergeBlock, render, state`, plus the module's `start` /
 * `dispose`). Like the injection it registers the status item right away when
 * the workbench is already there, otherwise once on DOMContentLoaded (the
 * workbench script is deferred). No timers, no observers. Page styles live in
 * `styles/metre-pr.css` (imported from styles.css).
 *
 * Inert when a legacy injection already owns `Pinkie.metrePr`; when this boot
 * runs first the injection sees the slot taken (`if (ns.metrePr) return;`) and
 * stays inert itself.
 */
import { createMetrePr, type MetrePrApi, type Workbench } from "./metre-pr.ts";

type MetrePrTarget = Record<string, unknown> & {
  document?: Document;
};

const WORKBENCH_KEY = "__pinkieWorkbench";

/** Installs the metre-pr bridge. Returns it, or null (no document / legacy owns it). */
export function installMetrePr(
  target: MetrePrTarget = globalThis as unknown as MetrePrTarget,
): MetrePrApi | null {
  const doc = target.document;
  if (!doc) {
    return null;
  }
  const existing = target.Pinkie as Record<string, unknown> | null | undefined;
  if (existing !== null && existing !== undefined && typeof existing !== "object") {
    return null;
  }
  if (existing && Object.hasOwn(existing, "metrePr")) {
    return null;
  }
  const workbench = (): Workbench | undefined => target[WORKBENCH_KEY] as Workbench | undefined;
  const pr = createMetrePr({
    doc,
    win: target as unknown as Window,
    now: () => Date.now(),
    setTimeout: (handler, timeout) => globalThis.setTimeout(handler, timeout) as unknown as number,
    clearTimeout: (handle) => globalThis.clearTimeout(handle),
    requestAnimationFrame: (callback) =>
      typeof globalThis.requestAnimationFrame === "function"
        ? globalThis.requestAnimationFrame(() => callback())
        : (globalThis.setTimeout(callback, 16) as unknown as number),
    cancelAnimationFrame: (handle) =>
      typeof globalThis.cancelAnimationFrame === "function"
        ? globalThis.cancelAnimationFrame(handle)
        : globalThis.clearTimeout(handle),
    workbench,
  });
  const pinkie = existing ?? {};
  if (pinkie !== existing) {
    target.Pinkie = pinkie as never;
  }
  Object.defineProperty(pinkie, "metrePr", {
    value: pr,
    enumerable: true,
    configurable: true,
  });
  pr.start();
  return pr;
}
