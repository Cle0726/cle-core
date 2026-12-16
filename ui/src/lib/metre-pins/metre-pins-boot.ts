/**
 * K6 metre-pins boot: installs the native Metre 置顶消息 (`metre-pins.ts`, ported
 * from super-pinkie `ui/injections/laolao-metre-pins.js`) on the Control UI.
 * Styles are already in `styles/metre-chat.css` (`.pk-metre-pin*`).
 *
 * Publishes `window.Pinkie.metre.pins = { stableId, paint }`, the injection's
 * shape, under the existing `Pinkie.metre` namespace (no new window global).
 * Page changes come through `window.Pinkie.domWatch.watch` (`always: true`),
 * read when attaching, like the injection.
 *
 * Coexistence: the injection has no start guard; it runs unconditionally and
 * sets `Pinkie.metre.pins` at its end. The entry module runs from the same
 * deferred queue as the legacy `<script defer>` injections and comes first, so
 * the decision waits for DOMContentLoaded (window load as the fallback;
 * "complete" decides at once), by which point every deferred injection has run:
 * if `Pinkie.metre.pins` is there the injection is live and the native module
 * stays inert; otherwise it installs once. Never both.
 */
import { createMetrePins, stableId, type MetrePins } from "./metre-pins.ts";

type DomWatchLike = {
  watch?: (
    selector: string,
    handler: () => void,
    options?: { always?: boolean },
  ) => { disconnect?: () => void } | null | undefined;
};

export type MetrePinsTarget = Record<string, unknown> & {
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

/** Installs now. Returns null without a DOM or when something already owns `Pinkie.metre.pins`. */
export function startMetrePins(
  target: MetrePinsTarget = globalThis as unknown as MetrePinsTarget,
): MetrePins | null {
  const doc = target.document;
  if (!doc?.documentElement) {
    return null;
  }
  const pinkieIn = asObject(target.Pinkie);
  const metreIn = asObject(pinkieIn?.metre);
  if (pinkieIn === null || metreIn === null || metreIn?.pins) {
    return null;
  }
  const pins = createMetrePins({
    doc,
    win: target as unknown as Window,
    storage: () => {
      try {
        return (target.localStorage as Storage | undefined) ?? null;
      } catch {
        return null;
      }
    },
    watch: (selector, handler) => {
      const domWatch = asObject(asObject(target.Pinkie)?.domWatch) as DomWatchLike | undefined;
      const handle = domWatch?.watch?.(selector, handler, { always: true });
      return handle?.disconnect ? () => handle.disconnect?.() : undefined;
    },
  });
  const pinkie = pinkieIn ?? {};
  const metre = metreIn ?? {};
  if (!pinkieIn) {
    target.Pinkie = pinkie;
  }
  if (!metreIn) {
    pinkie.metre = metre;
  }
  metre.pins = { stableId, paint: pins.paint };
  pins.attach();
  return pins;
}

/**
 * Boot entry. Only "complete" decides on the spot; "loading" and "interactive"
 * wait for DOMContentLoaded, with window load covering a call made after
 * DOMContentLoaded while readyState is still "interactive".
 */
export function installMetrePins(
  target: MetrePinsTarget = globalThis as unknown as MetrePinsTarget,
): void {
  const doc = target.document;
  if (!doc) {
    return;
  }
  if (doc.readyState === "complete") {
    startMetrePins(target);
    return;
  }
  const start = () => void startMetrePins(target);
  doc.addEventListener("DOMContentLoaded", start, { once: true });
  target.addEventListener?.("load", start, { once: true });
}
