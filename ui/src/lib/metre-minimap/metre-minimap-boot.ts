/**
 * K6 metre-minimap boot: native replacement for super-pinkie's
 * `ui/injections/laolao-metre-minimap.js` (the 小节线 timeline rail beside the
 * chat thread in metre mode).
 *
 * All drawing, jumping and repaint scheduling live in `createMetreMinimap`
 * (`./metre-minimap.ts`); this boot only supplies its deps from `window`,
 * publishes the legacy-compatible `window.Pinkie.metreMinimap` contract
 * (`layout` / `label` / `paint` / `schedule` / `jump` / `remove`, plus
 * `attach` / `detach`) and attaches it. Zero new observers or timers: repaints
 * ride `Pinkie.domWatch`, rAF and the minimap's own window listeners.
 *
 * Inert when the legacy injection is loaded: the decision waits for
 * DOMContentLoaded (or runs immediately if `readyState !== "loading"`), by
 * which time every deferred injection has already run, so if one already owns
 * `Pinkie.metreMinimap` the two never both paint.
 *
 * Source: ui/injections/laolao-metre-minimap.js
 */
import {
  createMetreMinimap,
  type MetreMinimap,
  type MetreMinimapDomWatch,
} from "./metre-minimap.ts";

/** The globals this boot reads; `window` in production, a stub in tests. */
export interface MetreMinimapTarget {
  document: Document;
  requestAnimationFrame(callback: FrameRequestCallback): number;
  setTimeout(callback: () => void, ms: number): ReturnType<typeof setTimeout>;
  clearTimeout(handle: ReturnType<typeof setTimeout>): void;
  addEventListener(type: string, listener: EventListener, options?: AddEventListenerOptions): void;
  removeEventListener(type: string, listener: EventListener): void;
  Pinkie?: unknown;
  [key: string]: unknown;
}

export interface MetreMinimapBoot {
  minimap: MetreMinimap;
  dispose(): void;
}

function resolvePinkie(target: MetreMinimapTarget): Record<string, unknown> | null {
  const existing = target.Pinkie;
  if (existing !== null && existing !== undefined && typeof existing !== "object") {
    return null;
  }
  const pinkie = (existing as Record<string, unknown> | null | undefined) ?? {};
  if (Object.hasOwn(pinkie, "metreMinimap")) {
    return null;
  }
  if (pinkie !== existing) {
    target.Pinkie = pinkie;
  }
  return pinkie;
}

function resolveDomWatch(pinkie: Record<string, unknown>): MetreMinimapDomWatch | null {
  const candidate = pinkie.domWatch as Partial<MetreMinimapDomWatch> | null | undefined;
  return typeof candidate?.watch === "function" ? (candidate as MetreMinimapDomWatch) : null;
}

/**
 * Installs immediately. Returns null when something else (the legacy
 * injection) already owns `Pinkie.metreMinimap`.
 */
export function startMetreMinimap(target: MetreMinimapTarget): MetreMinimapBoot | null {
  const pinkie = resolvePinkie(target);
  if (!pinkie) {
    return null;
  }
  const doc = target.document;
  const minimap = createMetreMinimap({
    document: doc,
    window: target as unknown as Window,
    pane: () =>
      doc.querySelector("openclaw-chat-pane[active]") || doc.querySelector("openclaw-chat-pane"),
    raf: (callback) => target.requestAnimationFrame(callback),
    domWatch: resolveDomWatch(pinkie),
    setTimeout: (callback, ms) => target.setTimeout(callback, ms),
    clearTimeout: (handle) => target.clearTimeout(handle),
  });

  pinkie.metreMinimap = minimap;
  minimap.attach();

  return {
    minimap,
    dispose() {
      minimap.detach();
      if (pinkie.metreMinimap === minimap) {
        delete pinkie.metreMinimap;
      }
    },
  };
}

/** Boot entry: decides at DOMContentLoaded, after every deferred injection has run. */
export function installMetreMinimap(target?: MetreMinimapTarget): () => void {
  const resolved =
    target ??
    (typeof window !== "undefined" ? (window as unknown as MetreMinimapTarget) : undefined);
  const doc = resolved?.document;
  if (!resolved || !doc) {
    return () => {};
  }
  let boot: MetreMinimapBoot | null = null;
  let pending: (() => void) | null = null;
  if (doc.readyState === "loading") {
    const onReady = (): void => {
      pending = null;
      boot = startMetreMinimap(resolved);
    };
    pending = onReady;
    doc.addEventListener("DOMContentLoaded", onReady, { once: true });
  } else {
    boot = startMetreMinimap(resolved);
  }
  return () => {
    if (pending) {
      doc.removeEventListener("DOMContentLoaded", pending);
      pending = null;
    }
    boot?.dispose();
    boot = null;
  };
}
