/**
 * K6 metre-queue boot: installs the native Metre "待发送" strip (`metre-queue.ts`,
 * ported from super-pinkie `ui/injections/laolao-metre-queue.js`).
 *
 * Publishes `window.PinkieMetreQueue = Object.freeze({ render, act })`, matching
 * the legacy injection's guard/surface. Waits for DOMContentLoaded (or window load
 * fallback; "complete" decides immediately) so any legacy `<script defer>` injection
 * runs first and the native module stays inert when `PinkieMetreQueue` is already set.
 */
import { createMetreQueue, type MetreQueueApi, type MetreQueueController } from "./metre-queue.ts";

export type MetreQueueTarget = Record<string, unknown> & {
  document?: Document;
  PinkieMetreQueue?: MetreQueueApi;
  addEventListener?: (
    type: string,
    listener: () => void,
    options?: AddEventListenerOptions,
  ) => void;
};

/** Installs now. Returns null without a DOM or when `PinkieMetreQueue` is already owned. */
export function startMetreQueue(
  target: MetreQueueTarget = globalThis as unknown as MetreQueueTarget,
): MetreQueueController | null {
  const doc = target.document;
  if (!doc?.documentElement || target.PinkieMetreQueue) {
    return null;
  }
  const controller = createMetreQueue({
    doc,
    win: target as unknown as Window,
  });
  target.PinkieMetreQueue = Object.freeze({
    render: controller.render,
    act: controller.act,
  });
  controller.attach();
  return controller;
}

/** Boot entry: defers until DOMContentLoaded/load unless `readyState === "complete"`. */
export function installMetreQueue(
  target: MetreQueueTarget = globalThis as unknown as MetreQueueTarget,
): void {
  const doc = target.document;
  if (!doc) {
    return;
  }
  if (doc.readyState === "complete") {
    startMetreQueue(target);
    return;
  }
  const start = () => {
    startMetreQueue(target);
  };
  doc.addEventListener("DOMContentLoaded", start, { once: true });
  target.addEventListener?.("load", start, { once: true });
}
