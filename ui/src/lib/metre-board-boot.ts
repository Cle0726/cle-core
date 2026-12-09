/**
 * N13 metre-board-data boot: thin controller that mounts the already-merged pure
 * `metre-board-data` modules (`createMetreBoardRpcClient`) onto the Control UI,
 * replacing the data half of super-pinkie `laolao-metre-board-data.js`.
 *
 * It owns no panel DOM: the board host (`SessionBoardController` / the structured
 * board host in the Metre shell) keeps rendering. This controller only fetches the
 * read-only `metre.board.*` RPCs through the connected gateway client, keeps the
 * client's view state, and announces it with a `pinkie:metre-board-state`
 * CustomEvent on `window` (detail = `MetreBoardStateView`) plus a
 * `data-metre-board-status` attribute on `<html>`.
 *
 * Yields to the legacy injection (`window.__pinkieMetreBoardData`), decided lazily
 * (after DOMContentLoaded and before every fetch) because the legacy script is deferred.
 * Publishes nothing on `window`.
 *
 * Source: ui/injections/laolao-metre-board-data.js
 */
import {
  createMetreBoardRpcClient,
  type MetreBoardRpcClient,
  type MetreBoardRpcTransport,
  type MetreBoardStateView,
} from "./metre-board-data/index.ts";

export const METRE_BOARD_STATE_EVENT = "pinkie:metre-board-state";
const LEGACY = ["_", "_pinkieMetreBoardData"].join("");
/** Both trigger a fetch, but only while the score panel is open (see `isBoardOpen`). */
const REFRESH_EVENTS = ["pinkie:run-view", "pinkie:metre-board-open"] as const;
const BOARD_OPEN_ATTR = "data-metre-board";
const REFRESH_DEBOUNCE_MS = 400;

export interface MetreBoardBootClient {
  request: (method: string, params?: unknown) => Promise<unknown>;
}

export interface MetreBoardBootTarget {
  document: Document;
  addEventListener(type: string, listener: EventListener): void;
  removeEventListener(type: string, listener: EventListener): void;
  dispatchEvent(event: Event): boolean;
  setTimeout: typeof setTimeout;
  clearTimeout: typeof clearTimeout;
  [key: string]: unknown;
}

export interface MetreBoardBoot {
  readonly client: MetreBoardRpcClient;
  /** Gateway connection changed; `null` marks the view stale. */
  setClient(client: MetreBoardBootClient | null): void;
  refresh(): Promise<void>;
  dispose(): void;
}

export function startMetreBoardBoot(
  target: MetreBoardBootTarget,
  initial: MetreBoardBootClient | null = null,
  now: () => number = Date.now,
): MetreBoardBoot | null {
  const doc = target.document;
  // The legacy injection is a deferred script that publishes its global only after
  // parsing, so yielding is decided lazily: once the document has finished loading,
  // and again before every fetch.
  const legacyOwns = (): boolean => Object.hasOwn(target, LEGACY);
  if (legacyOwns() && doc.readyState !== "loading") {
    return null;
  }
  let gateway: MetreBoardBootClient | null = initial;
  let timer: ReturnType<typeof setTimeout> | 0 = 0;
  let disposed = false;

  const rpc: MetreBoardRpcTransport = {
    request(method, params, timeoutMs) {
      if (!gateway) {
        return Promise.reject(new Error("gateway not connected"));
      }
      // GatewayBrowserClient.request takes only (method, params): the timeout is
      // enforced here on the client side and never sent as an RPC param.
      const pending = gateway.request(method, { ...params });
      return new Promise<unknown>((resolve, reject) => {
        const t = target.setTimeout(() => reject(new Error("request timed out")), timeoutMs);
        pending.then(
          (value) => {
            target.clearTimeout(t);
            resolve(value);
          },
          (error: unknown) => {
            target.clearTimeout(t);
            reject(error);
          },
        );
      });
    },
  };
  const client = createMetreBoardRpcClient({ rpc, now });

  let announced = false;
  const announce = (): void => {
    announced = true;
    const view: MetreBoardStateView = client.getViewState();
    doc.documentElement.setAttribute("data-metre-board-status", view.status);
    target.dispatchEvent(new CustomEvent(METRE_BOARD_STATE_EVENT, { detail: view }));
  };

  let yielded = false;
  const yieldedToLegacy = (): boolean => {
    if (yielded) {
      return true;
    }
    if (doc.readyState !== "loading" && legacyOwns()) {
      yielded = true;
      teardown();
    }
    return yielded;
  };
  const isMetre = () => doc.documentElement.getAttribute("data-laolao-mode") === "metre";
  // Legacy contract (`laolao-metre-board-data.js` refresh/refreshSoon): never pull the full
  // snapshot while the score panel is closed. The board host marks the open state on <html>;
  // opening dispatches `pinkie:metre-board-open`, closing removes the attribute.
  const isBoardOpen = () => doc.documentElement.hasAttribute(BOARD_OPEN_ATTR);

  async function refresh(): Promise<void> {
    if (disposed || !isMetre() || !isBoardOpen() || yieldedToLegacy()) {
      return;
    }
    if (!gateway) {
      client.markDisconnected();
      announce();
      return;
    }
    await client.fetchSnapshot();
    // The legacy injection may have taken over (DOMContentLoaded) while the fetch was in flight.
    if (!disposed && !yielded) {
      announce();
    }
  }

  const schedule = (): void => {
    if (timer || disposed || yielded) {
      return;
    }
    timer = target.setTimeout(() => {
      timer = 0;
      void refresh();
    }, REFRESH_DEBOUNCE_MS);
  };
  const onEvent: EventListener = () => schedule();
  function teardown(): void {
    if (timer) {
      target.clearTimeout(timer);
      timer = 0;
    }
    for (const type of REFRESH_EVENTS) {
      target.removeEventListener(type, onEvent);
    }
    target.removeEventListener("DOMContentLoaded", onReady);
    if (doc.documentElement.getAttribute("data-metre-board-status") !== null && announced) {
      doc.documentElement.removeAttribute("data-metre-board-status");
    }
  }
  const onReady: EventListener = () => {
    target.removeEventListener("DOMContentLoaded", onReady);
    yieldedToLegacy();
  };
  for (const type of REFRESH_EVENTS) {
    target.addEventListener(type, onEvent);
  }
  if (doc.readyState === "loading") {
    target.addEventListener("DOMContentLoaded", onReady);
  }

  return {
    client,
    setClient(next) {
      if (next === gateway) {
        return;
      }
      const was = gateway;
      gateway = next;
      if (was && !next) {
        if (isMetre() && !yieldedToLegacy()) {
          client.markDisconnected();
          announce();
        }
      } else if (next) {
        schedule();
      }
    },
    refresh,
    dispose() {
      disposed = true;
      teardown();
      doc.documentElement.removeAttribute("data-metre-board-status");
    },
  };
}
