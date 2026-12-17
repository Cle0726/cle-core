/**
 * K6 metre-web-flag boot: installs the experimental `/metre/` toggle & rollback
 * controls (`metre-web-flag.ts`, ported from super-pinkie
 * `ui/injections/laolao-metre-web-flag.js`).
 *
 * Coexistence: waits for DOMContentLoaded (or window load fallback; "complete"
 * decides immediately) so any legacy `<script defer>` injection registers its
 * `pinkie:settings-engines` listener first and marks `dataset.pkMetreWebFlag = "1"`
 * on mounted hosts. Also guards `window.Pinkie.metreWebFlag` against double install.
 */
import { createMetreWebFlag, type MetreWebFlagController } from "./metre-web-flag.ts";

export type MetreWebFlagTarget = Record<string, unknown> & {
  document?: Document;
  addEventListener?: (
    type: string,
    listener: () => void,
    options?: AddEventListenerOptions,
  ) => void;
};

function asObject(value: unknown): Record<string, unknown> | null | undefined {
  if (value === null || value === undefined) {
    return undefined;
  }
  return typeof value === "object" ? (value as Record<string, unknown>) : null;
}

/** Installs now. Returns null without a DOM or when `Pinkie.metreWebFlag` is already owned. */
export function startMetreWebFlag(
  target: MetreWebFlagTarget = globalThis as unknown as MetreWebFlagTarget,
): MetreWebFlagController | null {
  const doc = target.document;
  if (!doc?.documentElement) {
    return null;
  }
  const pinkieIn = asObject(target.Pinkie);
  if (pinkieIn === null || pinkieIn?.metreWebFlag) {
    return null;
  }
  const controller = createMetreWebFlag({
    doc,
    win: target as unknown as Window,
  });
  const pinkie = pinkieIn ?? {};
  if (!pinkieIn) {
    target.Pinkie = pinkie;
  }
  pinkie.metreWebFlag = Object.freeze({ mount: controller.mount });
  controller.attach();
  return controller;
}

/** Boot entry: defers until DOMContentLoaded/load unless `readyState === "complete"`. */
export function installMetreWebFlag(
  target: MetreWebFlagTarget = globalThis as unknown as MetreWebFlagTarget,
): void {
  const doc = target.document;
  if (!doc) {
    return;
  }
  if (doc.readyState === "complete") {
    startMetreWebFlag(target);
    return;
  }
  const start = () => {
    startMetreWebFlag(target);
  };
  doc.addEventListener("DOMContentLoaded", start, { once: true });
  target.addEventListener?.("load", start, { once: true });
}
