/**
 * K6 metre-allow boot: native replacement for super-pinkie
 * `ui/injections/laolao-metre-allow.js` (+ `.css`) — the Metre「允许的命令」card
 * in the Pinkie settings popover.
 *
 * Wires the typed `createMetreAllow` module to the real document / window:
 * - the gateway is read lazily from `window.__laolaoSidebar.gwRequest` on every
 *   call (never written), exactly like the injection, so a sidebar that
 *   connects later still works and a missing one still reports「还没连上网关」;
 * - the re-show refresh runs on the shared `Pinkie.domWatch.poll` (no new
 *   observer, no own timer), like the injection.
 *
 * Publishes `Pinkie.metreAllow = { reload }` with the injection's shape. Styles
 * live in `styles/metre-allow.css` (imported from styles.css).
 *
 * Inert when a legacy injection already owns `Pinkie.metreAllow`; when this
 * boot runs first the injection sees the slot taken
 * (`if (window.Pinkie.metreAllow) return;`) and stays inert itself.
 */
import { createMetreAllow, type GwRequest, type MetreAllow } from "./metre-allow.ts";

type DomWatchLike = {
  poll?: (handler: () => void, ms: number) => { stop?: () => void } | undefined;
};

type MetreAllowTarget = Record<string, unknown> & {
  document?: Document;
};

const NO_GATEWAY = "还没连上网关";
const SIDEBAR_KEY = "__laolaoSidebar";

function asObject(value: unknown): Record<string, unknown> | null | undefined {
  if (value === null || value === undefined) {
    return value;
  }
  return typeof value === "object" ? (value as Record<string, unknown>) : null;
}

/** Installs the metre-allow card. Returns it, or null (no document / legacy owns it). */
export function installMetreAllow(
  target: MetreAllowTarget = globalThis as unknown as MetreAllowTarget,
): MetreAllow | null {
  const doc = target.document;
  if (!doc) {
    return null;
  }
  const pinkieIn = asObject(target.Pinkie);
  if (pinkieIn === null) {
    return null;
  }
  if (pinkieIn && pinkieIn.metreAllow) {
    return null;
  }

  const gwRequest: GwRequest = (method, params, timeout) => {
    const sidebar = asObject(target[SIDEBAR_KEY]);
    const request = sidebar?.gwRequest;
    return typeof request === "function"
      ? (request as GwRequest).call(sidebar, method, params, timeout)
      : Promise.reject(new Error(NO_GATEWAY));
  };

  const allow = createMetreAllow({
    doc,
    win: target as unknown as Window,
    gwRequest,
    poll: (handler, ms) => {
      const domWatch = asObject(target.Pinkie)?.domWatch as DomWatchLike | undefined;
      const handle = domWatch?.poll?.(handler, ms);
      return handle?.stop ? () => handle.stop?.() : undefined;
    },
    warn: (...args) => globalThis.console?.warn?.(...args),
  });

  const pinkie = pinkieIn ?? {};
  if (pinkie !== pinkieIn) {
    target.Pinkie = pinkie as never;
  }
  pinkie.metreAllow = { reload: allow.reload };
  allow.attach();
  return allow;
}
