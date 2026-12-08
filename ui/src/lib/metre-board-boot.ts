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
 * Inert when the legacy injection is loaded (`window.__pinkieMetreBoardData`).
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
const REFRESH_EVENTS = ["pinkie:run-view", "pinkie:metre-board-open"] as const;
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
  if (Object.hasOwn(target, LEGACY)) {
    return null;
  }
  const doc = target.document;
  let gateway: MetreBoardBootClient | null = initial;
  let timer: ReturnType<typeof setTimeout> | 0 = 0;
  let disposed = false;

  const rpc: MetreBoardRpcTransport = {
    request(method, params, timeoutMs) {
      if (!gateway) {
        return Promise.reject(new Error("gateway not connected"));
      }
      return gateway.request(method, { ...params, timeoutMs });
    },
  };
  const client = createMetreBoardRpcClient({ rpc, now });

  const announce = (): void => {
    const view: MetreBoardStateView = client.getViewState();
    doc.documentElement.setAttribute("data-metre-board-status", view.status);
    target.dispatchEvent(new CustomEvent(METRE_BOARD_STATE_EVENT, { detail: view }));
  };

  const isMetre = () => doc.documentElement.getAttribute("data-laolao-mode") === "metre";

  async function refresh(): Promise<void> {
    if (disposed || !isMetre()) {
      return;
    }
    if (!gateway) {
      client.markDisconnected();
      announce();
      return;
    }
    await client.fetchSnapshot();
    if (!disposed) {
      announce();
    }
  }

  const schedule = (): void => {
    if (timer || disposed) {
      return;
    }
    timer = target.setTimeout(() => {
      timer = 0;
      void refresh();
    }, REFRESH_DEBOUNCE_MS);
  };
  const onEvent: EventListener = () => schedule();
  for (const type of REFRESH_EVENTS) {
    target.addEventListener(type, onEvent);
  }

  return {
    client,
    setClient(next) {
      const was = gateway;
      gateway = next;
      if (was && !next) {
        client.markDisconnected();
        announce();
      } else if (next) {
        schedule();
      }
    },
    refresh,
    dispose() {
      disposed = true;
      if (timer) {
        target.clearTimeout(timer);
        timer = 0;
      }
      for (const type of REFRESH_EVENTS) {
        target.removeEventListener(type, onEvent);
      }
      doc.documentElement.removeAttribute("data-metre-board-status");
    },
  };
}
