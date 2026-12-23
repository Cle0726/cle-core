/**
 * K6 metre-backdrop boot: native replacement for super-pinkie
 * `ui/injections/laolao-metre-backdrop.js` (Metre 首页 / 对话页底部的像素画带).
 *
 * Attaches the DI controller {@link createMetreBackdrop} (scene + pacing already migrated, but
 * never imported) and fills its deps exactly as the injection's own boot did:
 *   - session lamps read the board-data injection's `__pinkieMetreBoardData.data.sessions`,
 *     the brand page's `__pinkieMetreBrand.isOpen`, the stage's `PinkieMetreStage.lowStaff`
 *     (all read-only, never written);
 *   - root attributes / shell structure go through the shared `dom-watch` helpers (no new
 *     MutationObserver here); the shell watch keeps the injection's subtree + record filter;
 *   - a tap on the backdrop dispatches `pinkie:metre-tap` ({ x, y }) for the composer cat.
 * Publishes the existing `window.__pinkieMetreBackdrop` acceptance/ownership
 * contract and the native `Pinkie.metreBackdrop` alias, with identical live
 * mounted / running / breathing / step / lamps / tap / preview / sync members.
 *
 * Decides at DOMContentLoaded, after every deferred injection has run: inert when the legacy
 * injection already owns `__pinkieMetreBackdrop` (or something owns `Pinkie.metreBackdrop`).
 */
import { createObserver, observe } from "../dom-watch/dom-watch.ts";
import { createMetreBackdrop, type LampState, type MetreBackdrop } from "./metre-backdrop.ts";

// Established Product legacy ownership contract and read-only upstream ports.
const LEGACY_OWNER = "__pinkieMetreBackdrop";
const BOARD_DATA = "__pinkieMetreBoardData";
const BRAND = "__pinkieMetreBrand";
const STAGE = "PinkieMetreStage";
// Structure changes inside these do not move the band (same filter as the injection).
const SHELL_QUIET = ".chat-thread, .pk-metre-board, .pk-metre-brand, .pk-metre-backdrop";

export type MetreBackdropTarget = Record<string, unknown> & {
  document?: Document;
};

export type MetreBackdropBridge = {
  readonly mounted: boolean;
  readonly running: boolean;
  readonly breathing: boolean;
  readonly step: number;
  readonly lamps: LampState[];
  tap(x: number, y: number): boolean;
  preview(list: LampState[] | null): void;
  sync(): void;
};

export type MetreBackdropBoot = {
  bridge: MetreBackdropBridge;
  backdrop: MetreBackdrop;
  dispose: () => void;
};

type Stage = { lowStaff: (canvas: HTMLCanvasElement | null, low: boolean) => void };

function resolvePinkie(target: MetreBackdropTarget): Record<string, unknown> | null {
  const existing = target.Pinkie;
  if (existing !== null && existing !== undefined && typeof existing !== "object") {
    return null;
  }
  const pinkie = (existing as Record<string, unknown> | null | undefined) ?? {};
  if (Object.hasOwn(pinkie, "metreBackdrop")) {
    return null;
  }
  if (pinkie !== existing) {
    target.Pinkie = pinkie;
  }
  return pinkie;
}

/** Attaches now. Returns null when the legacy injection (or another owner) is in place. */
export function startMetreBackdrop(
  target: MetreBackdropTarget = globalThis as unknown as MetreBackdropTarget,
): MetreBackdropBoot | null {
  const doc = target.document;
  if (!doc || Object.hasOwn(target, LEGACY_OWNER)) {
    return null;
  }
  const pinkie = resolvePinkie(target);
  if (!pinkie) {
    return null;
  }
  const win = target as unknown as Window;

  const backdrop = createMetreBackdrop({
    doc,
    win,
    now: () => Date.now(),
    random: () => Math.random(),
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: (handle) => {
      if (handle !== null) {
        clearTimeout(handle);
      }
    },
    raf: (cb) =>
      typeof win.requestAnimationFrame === "function"
        ? win.requestAnimationFrame(cb)
        : (setTimeout(cb, 16) as unknown as number),
    cancelRaf: (handle) => {
      if (typeof win.cancelAnimationFrame === "function") {
        win.cancelAnimationFrame(handle);
      } else {
        clearTimeout(handle);
      }
    },
    getSessions: () =>
      (target[BOARD_DATA] as { data?: { sessions?: unknown } } | null | undefined)?.data?.sessions,
    // The run state arrives through `pinkie:run-view`, which the controller listens to itself.
    getRunActive: () => false,
    isBrandOpen: () => Boolean((target[BRAND] as { isOpen?: unknown } | null | undefined)?.isOpen),
    getShell: () => doc.querySelector("openclaw-app"),
    get stage() {
      const stage = target[STAGE] as Stage | null | undefined;
      return typeof stage?.lowStaff === "function" ? stage : null;
    },
    observeResize: (el, cb) => {
      if (typeof ResizeObserver !== "function") {
        return () => {};
      }
      const ro = new ResizeObserver(() => cb());
      ro.observe(el);
      return () => ro.disconnect();
    },
    observeDom: (el, cb, opts) => {
      if (opts.childList) {
        // Shell: page swaps change main's class deep inside; the chat stream does not count.
        const watcher = createObserver((records) => {
          if (
            records.some(
              (record) =>
                !(record.target instanceof Element) || !record.target.closest(SHELL_QUIET),
            )
          ) {
            cb();
          }
        });
        watcher.watch(el, opts);
        return () => watcher.disconnect();
      }
      const watcher = observe(el, () => cb(), opts);
      return () => watcher.disconnect();
    },
    emitTap: (x, y) => {
      win.dispatchEvent(new CustomEvent("pinkie:metre-tap", { detail: { x, y } }));
    },
  });
  backdrop.attach();

  const bridge: MetreBackdropBridge = Object.freeze({
    get mounted() {
      return backdrop.mounted;
    },
    get running() {
      return backdrop.running;
    },
    get breathing() {
      return backdrop.breathing;
    },
    get step() {
      return backdrop.step;
    },
    get lamps() {
      return backdrop.lamps;
    },
    tap: (x: number, y: number) => backdrop.tap(x, y),
    preview: (list: LampState[] | null) => backdrop.preview(list),
    sync: () => backdrop.sync(),
  });
  // Native installed first, so it wins: a late `Pinkie.metreBackdrop = …` write is ignored
  // instead of throwing (same accessor form as image-viewer-boot.ts, #432).
  Object.defineProperty(pinkie, "metreBackdrop", {
    get: () => bridge,
    set: () => {},
    enumerable: true,
    configurable: true,
  });

  // Existing Product uses this exact global as its ownership guard. After
  // the deferred owner decision, publish the same frozen bridge under both
  // names, and never claim or replace a foreign alias.
  Object.defineProperty(target, LEGACY_OWNER, {
    get: () => bridge,
    enumerable: true,
    configurable: true,
  });
  return {
    bridge,
    backdrop,
    dispose() {
      backdrop.destroy();
      if (Object.getOwnPropertyDescriptor(pinkie, "metreBackdrop")?.get?.() === bridge) {
        delete pinkie.metreBackdrop;
      }
      if (Object.getOwnPropertyDescriptor(target, LEGACY_OWNER)?.get?.() === bridge) {
        delete target[LEGACY_OWNER];
      }
    },
  };
}

const pending = new WeakSet<object>();
/** Boot entry: decides once after deferred scripts, even during interactive. */
export function installMetreBackdrop(
  target: MetreBackdropTarget = globalThis as unknown as MetreBackdropTarget,
): MetreBackdropBoot | null {
  const doc = target.document;
  if (!doc) {
    return null;
  }
  if (doc.readyState === "complete") {
    return startMetreBackdrop(target);
  }
  if (pending.has(target)) {
    return null;
  }
  pending.add(target);
  const win = target as unknown as Window;
  const decide = () => {
    doc.removeEventListener("DOMContentLoaded", decide);
    win.removeEventListener("load", decide);
    pending.delete(target);
    startMetreBackdrop(target);
  };
  doc.addEventListener("DOMContentLoaded", decide, { once: true });
  win.addEventListener("load", decide, { once: true });
  return null;
}
