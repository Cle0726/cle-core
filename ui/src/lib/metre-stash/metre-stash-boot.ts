/**
 * K6 metre-stash boot: installs the native Metre draft stash ("Rest") button and
 * popup menu (`metre-stash.ts`, ported from super-pinkie
 * `ui/injections/laolao-metre-stash.js`).
 *
 * Publishes `window.Pinkie.metreStash = Object.freeze({ paint, stashNow, restore, drop })`
 * under the existing `window.Pinkie` namespace (no new window global).
 *
 * Coexistence: waits for DOMContentLoaded (or window load fallback; "complete"
 * decides immediately) so any legacy `<script defer>` injection runs first. If
 * `window.Pinkie.metreStash` is already defined, the native module stays inert.
 */
import { createMetreStash, type MetreStashController } from "./metre-stash.ts";

export type MetreStashTarget = Record<string, unknown> & {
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

/** Installs now. Returns null without a DOM or when `Pinkie.metreStash` is already owned. */
export function startMetreStash(
  target: MetreStashTarget = globalThis as unknown as MetreStashTarget,
): MetreStashController | null {
  const doc = target.document;
  if (!doc?.documentElement) {
    return null;
  }
  const pinkieIn = asObject(target.Pinkie);
  if (pinkieIn === null || pinkieIn?.metreStash) {
    return null;
  }
  const controller = createMetreStash({
    doc,
    win: target as unknown as Window,
    storage: () => {
      try {
        return (target.localStorage as Storage | undefined) ?? null;
      } catch {
        return null;
      }
    },
  });
  const pinkie = pinkieIn ?? {};
  if (!pinkieIn) {
    target.Pinkie = pinkie;
  }
  pinkie.metreStash = Object.freeze({
    paint: controller.paint,
    stashNow: controller.stashNow,
    restore: controller.restore,
    drop: controller.drop,
  });
  controller.attach();
  return controller;
}

/** Boot entry: defers until DOMContentLoaded/load unless `readyState === "complete"`. */
export function installMetreStash(
  target: MetreStashTarget = globalThis as unknown as MetreStashTarget,
): void {
  const doc = target.document;
  if (!doc) {
    return;
  }
  if (doc.readyState === "complete") {
    startMetreStash(target);
    return;
  }
  const start = () => {
    startMetreStash(target);
  };
  doc.addEventListener("DOMContentLoaded", start, { once: true });
  target.addEventListener?.("load", start, { once: true });
}
