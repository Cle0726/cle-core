/**
 * K6 metre-ship boot: native replacement for super-pinkie
 * `ui/injections/laolao-metre-ship.js` (the「Ship」bar — 提交… / 开 PR… — at the
 * bottom of the Metre engine drawer's「改动」panel, `.pk-eng-drawer`).
 *
 * Wires the typed `createMetreShip` module to the real document / window:
 * - the gateway is read lazily from `window.__laolaoSidebar.gwRequest` on every
 *   call (never written), exactly like the injection, so a sidebar that
 *   connects later still works and a missing one still reports
 *  「还没连上本机服务」;
 * - drawers are discovered through the shared `Pinkie.domWatch.watch`
 *   observer (no new MutationObserver, no timers), like the injection.
 *
 * Publishes `Pinkie.metre.ship` with the injection's shape (`decorate`,
 * `stateOf`, plus the module's `start` / `dispose`). Starts right away when
 * `Pinkie.domWatch` is already there, otherwise once on DOMContentLoaded.
 * Page styles live in `styles/metre-ship.css` (imported from styles.css).
 *
 * Inert when a legacy injection already owns `Pinkie.metre.ship`; when this
 * boot runs first the injection sees the slot taken (`if (ns.ship) return;`)
 * and stays inert itself.
 */
import { createMetreShip, type MetreShip, type ObserveHandle } from "./metre-ship.ts";

type GwRequest = (method: string, params: unknown, timeout?: number) => Promise<unknown>;

type DomWatchLike = {
  watch?: (
    selector: string,
    handler: () => void,
    options?: { immediate?: boolean },
  ) => {
    disconnect: () => void;
  };
};

type MetreShipTarget = Record<string, unknown> & {
  document?: Document;
};

const DRAWER = ".pk-eng-drawer";
const NO_GATEWAY = "还没连上本机服务";
const SIDEBAR_KEY = "__laolaoSidebar";

function asObject(value: unknown): Record<string, unknown> | null | undefined {
  if (value === null || value === undefined) {
    return value;
  }
  return typeof value === "object" ? (value as Record<string, unknown>) : null;
}

/** Installs the metre-ship bridge. Returns it, or null (no document / legacy owns it). */
export function installMetreShip(
  target: MetreShipTarget = globalThis as unknown as MetreShipTarget,
): MetreShip | null {
  const doc = target.document;
  if (!doc) {
    return null;
  }
  const pinkieIn = asObject(target.Pinkie);
  if (pinkieIn === null) {
    return null;
  }
  const metreIn = pinkieIn ? asObject(pinkieIn.metre) : undefined;
  if (metreIn === null) {
    return null;
  }
  if (metreIn && Object.hasOwn(metreIn, "ship")) {
    return null;
  }

  const domWatch = (): DomWatchLike | undefined =>
    asObject(target.Pinkie)?.domWatch as DomWatchLike | undefined;
  const gwRequest: GwRequest = (method, params, timeout) => {
    const sidebar = asObject(target[SIDEBAR_KEY]);
    const request = sidebar?.gwRequest;
    return typeof request === "function"
      ? (request as GwRequest).call(sidebar, method, params, timeout)
      : Promise.reject(new Error(NO_GATEWAY));
  };

  const ship = createMetreShip({
    doc,
    win: target as unknown as Window,
    now: () => Date.now(),
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
    requestAnimationFrame: ((callback: FrameRequestCallback) =>
      typeof globalThis.requestAnimationFrame === "function"
        ? globalThis.requestAnimationFrame(callback)
        : globalThis.setTimeout(() => callback(Date.now()), 16)) as typeof requestAnimationFrame,
    cancelAnimationFrame: ((handle: number) =>
      typeof globalThis.cancelAnimationFrame === "function"
        ? globalThis.cancelAnimationFrame(handle)
        : globalThis.clearTimeout(handle)) as typeof cancelAnimationFrame,
    gwRequest,
    // Shared Pinkie.domWatch observer instead of a new MutationObserver; the
    // module's start() already scans once, which stands in for `immediate`.
    observe: (_node, _options, callback): ObserveHandle => {
      const handle = domWatch()?.watch?.(DRAWER, () => callback());
      return handle ?? { disconnect: () => {} };
    },
  });

  const pinkie = pinkieIn ?? {};
  if (pinkie !== pinkieIn) {
    target.Pinkie = pinkie as never;
  }
  const metre = metreIn ?? {};
  if (metre !== metreIn) {
    pinkie.metre = metre;
  }
  Object.defineProperty(metre, "ship", {
    value: ship,
    enumerable: true,
    configurable: true,
  });

  if (typeof domWatch()?.watch === "function") {
    ship.start();
  } else {
    doc.addEventListener("DOMContentLoaded", () => ship.start(), { once: true });
  }
  return ship;
}
