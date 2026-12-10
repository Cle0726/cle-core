/**
 * K6 metre-lock boot: installs the native `window.__pinkieMetreLock`
 * (ported from super-pinkie `ui/injections/laolao-metre-lock.js`, styles in
 * `styles/metre-lock.css`). Readers that are still injections:
 * laolao-mode-switcher, -native, -settings-user (also listens for
 * `pinkie:metre-lock-change`) and -sidebar.
 *
 * The gateway is read lazily from `window.__laolaoSidebar.gwRequest` on every
 * call, exactly like the injection.
 *
 * Coexistence: the legacy file starts with `if (window.__pinkieMetreLock)
 * return;`. The entry module runs from the same deferred queue as the legacy
 * `<script defer>` injections and comes first, with readyState already
 * "interactive", so installing then would switch the injection off. The
 * decision therefore waits for DOMContentLoaded (window load as the fallback;
 * "complete" decides at once): a legacy object is never overwritten and the
 * native gate stays inert; without it the native gate is installed once.
 * Only the metre-web app (/metre/) has its own lock-gate; this does not touch it.
 */
import { createMetreLock, type MetreLock, type MetreLockRpc } from "./metre-lock.ts";

export const METRE_LOCK_KEY = "__pinkieMetreLock";
const SIDEBAR_KEY = "__laolaoSidebar";
const NO_GATEWAY = "还没有连上后台服务";

export type MetreLockTarget = Record<string, unknown> & {
  document?: Document;
  addEventListener?: (
    type: string,
    listener: () => void,
    options?: AddEventListenerOptions,
  ) => void;
};

function gatewayOf(target: MetreLockTarget) {
  const sidebar = target[SIDEBAR_KEY] as { gwRequest?: unknown } | null | undefined;
  const request = sidebar && typeof sidebar === "object" ? sidebar.gwRequest : undefined;
  return typeof request === "function" ? { sidebar, request: request as MetreLockRpc } : null;
}

/** Installs now. Returns null when there is no DOM or something already owns the slot. */
export function startMetreLock(
  target: MetreLockTarget = globalThis as unknown as MetreLockTarget,
): MetreLock | null {
  const doc = target.document;
  if (!doc?.documentElement || Object.hasOwn(target, METRE_LOCK_KEY)) {
    return null;
  }
  const lock = createMetreLock({
    doc,
    win: target as unknown as Window,
    rpc: (method, params, timeout) => {
      const gateway = gatewayOf(target);
      return gateway
        ? gateway.request.call(gateway.sidebar, method, params, timeout)
        : Promise.reject(new Error(NO_GATEWAY));
    },
    hasGateway: () => Boolean(gatewayOf(target)),
    warn: (...args) => globalThis.console?.warn?.(...args),
  });
  Object.defineProperty(target, METRE_LOCK_KEY, {
    value: Object.freeze({ ...lock.bridge }),
    writable: false,
    enumerable: true,
    configurable: false,
  });
  lock.attach();
  return lock;
}

/**
 * Boot entry. Only "complete" decides on the spot; "loading" and
 * "interactive" wait for DOMContentLoaded, with window load covering a call
 * made after DOMContentLoaded while readyState is still "interactive".
 */
export function installMetreLock(
  target: MetreLockTarget = globalThis as unknown as MetreLockTarget,
): void {
  const doc = target.document;
  if (!doc) {
    return;
  }
  if (doc.readyState === "complete") {
    startMetreLock(target);
    return;
  }
  const start = () => void startMetreLock(target);
  doc.addEventListener("DOMContentLoaded", start, { once: true });
  target.addEventListener?.("load", start, { once: true });
}
