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
 * When legacy is absent, publishes the established read-only board-data
 * bridge for the retained backstage and backdrop session consumers.
 *
 * Source: ui/injections/laolao-metre-board-data.js
 */
import {
  createMetreBoardRpcClient,
  type MetreBoardRpcClient,
  type MetreBoardRpcTransport,
  type MetreBoardStateView,
  type MetreBoardSnapshotView,
  type MetreBoardVoiceView,
} from "./metre-board-data/index.ts";

export const METRE_BOARD_STATE_EVENT = "pinkie:metre-board-state";
const LEGACY = ["_", "_pinkieMetreBoardData"].join("");
const SESSION_SELECTED = "pinkie:session-selected";
/** Both trigger a fetch, but only while the score panel is open (see `isBoardOpen`). */
const REFRESH_EVENTS = ["pinkie:run-view", "pinkie:metre-board-open"] as const;
const BOARD_OPEN_ATTR = "data-metre-board";
const REFRESH_DEBOUNCE_MS = 400;

/** The published legacy consumers need the session identity and display state only. */
export interface MetreBoardLegacySession {
  readonly key: string;
  readonly threadId: string;
  readonly title: string;
  readonly engineName: string | null;
  readonly external: boolean;
  readonly state: MetreBoardVoiceView["mark"];
  readonly status: string;
}

interface MetreBoardLegacyData {
  readonly sessions: readonly MetreBoardLegacySession[];
}

export interface MetreBoardLegacyBridge {
  refresh(): void;
  readonly data: MetreBoardLegacyData | null;
  readonly stale: boolean;
}

function projectLegacyData(snapshot: MetreBoardSnapshotView): MetreBoardLegacyData {
  return Object.freeze({
    sessions: Object.freeze(
      snapshot.voices.map((voice) =>
        Object.freeze({
          key: voice.threadId,
          threadId: voice.threadId,
          // `provider` is a protocol identifier, not the legacy engine display name.
          title: voice.title || voice.provider || "引擎",
          engineName: null,
          external: voice.external,
          state: voice.mark,
          status: voice.status || voice.mark,
        }),
      ),
    ),
  });
}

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
  let bridge: MetreBoardLegacyBridge | null = null;
  const legacyOwns = (): boolean => Object.hasOwn(target, LEGACY) && target[LEGACY] !== bridge;
  if (legacyOwns() && doc.readyState !== "loading") {
    return null;
  }
  let gateway: MetreBoardBootClient | null = initial;
  let lastConnected: MetreBoardBootClient | null = initial;
  let timer: ReturnType<typeof setTimeout> | 0 = 0;
  let disposed = false;
  let generation = 0;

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
    const requestedGeneration = generation;
    const result = await client.fetchSnapshot();
    // The legacy injection may have taken over (DOMContentLoaded) while the fetch was in flight.
    if (!disposed && requestedGeneration === generation && !yieldedToLegacy()) {
      announce();
      // The RPC client stores only the initiating caller's parsed snapshot; coalesced
      // callers parse their own copies. Notify the retained data consumers only after
      // the accepted snapshot is published and still belongs to our bridge. Native
      // state listeners may synchronously change selection or dispose this boot.
      if (
        result.ok &&
        !disposed &&
        requestedGeneration === generation &&
        bridge &&
        target[LEGACY] === bridge &&
        client.getViewState().status === "ready" &&
        client.getViewState().snapshot === result.data
      ) {
        target.dispatchEvent(new CustomEvent("pinkie:metre-board-data"));
      }
    }
  }

  const schedule = (delay = REFRESH_DEBOUNCE_MS): void => {
    if (timer || disposed || yielded) {
      return;
    }
    timer = target.setTimeout(() => {
      timer = 0;
      void refresh();
    }, delay);
  };
  const onEvent: EventListener = () => schedule();
  const onSessionSelected: EventListener = () => {
    if (disposed || yieldedToLegacy()) {
      return;
    }
    generation += 1;
    client.clearSnapshot();
    if (isMetre() && isBoardOpen()) {
      announce();
    }
    schedule();
  };
  let lastSnapshot: MetreBoardSnapshotView | null = null;
  let projected: MetreBoardLegacyData | null = null;
  function claimBridge(): void {
    if (disposed || yieldedToLegacy() || bridge) {
      return;
    }
    bridge = Object.freeze({
      refresh: () => {
        if (isMetre() && isBoardOpen()) {
          schedule(0);
        }
      },
      get data() {
        if (disposed || yielded) {
          return null;
        }
        const snapshot = client.getViewState().snapshot;
        if (snapshot !== lastSnapshot) {
          lastSnapshot = snapshot;
          projected = snapshot ? projectLegacyData(snapshot) : null;
        }
        return projected;
      },
      get stale() {
        const { status } = client.getViewState();
        return !disposed && !yielded && (status === "stale" || status === "error");
      },
    });
    Object.defineProperty(target, LEGACY, {
      value: bridge,
      configurable: true,
      writable: true,
      enumerable: true,
    });
  }
  function teardown(): void {
    if (timer) {
      target.clearTimeout(timer);
      timer = 0;
    }
    for (const type of REFRESH_EVENTS) {
      target.removeEventListener(type, onEvent);
    }
    target.removeEventListener("DOMContentLoaded", onReady);
    target.removeEventListener("load", onReady);
    target.removeEventListener(SESSION_SELECTED, onSessionSelected);
    if (bridge && target[LEGACY] === bridge) {
      delete target[LEGACY];
    }
    if (doc.documentElement.getAttribute("data-metre-board-status") !== null && announced) {
      doc.documentElement.removeAttribute("data-metre-board-status");
    }
  }
  const onReady: EventListener = () => {
    target.removeEventListener("DOMContentLoaded", onReady);
    target.removeEventListener("load", onReady);
    claimBridge();
  };
  for (const type of REFRESH_EVENTS) {
    target.addEventListener(type, onEvent);
  }
  target.addEventListener(SESSION_SELECTED, onSessionSelected);
  if (doc.readyState === "complete") {
    claimBridge();
  } else {
    target.addEventListener("DOMContentLoaded", onReady);
    target.addEventListener("load", onReady);
  }

  return {
    client,
    setClient(next) {
      if (next === gateway) {
        return;
      }
      const was = gateway;
      gateway = next;
      if (disposed || yieldedToLegacy()) {
        return;
      }
      generation += 1;
      if (was && !next) {
        // Keep stale data across an ordinary disconnect from the same client,
        // but invalidate pending reads even if another mode is visible.
        client.markDisconnected();
        if (isMetre()) {
          announce();
        }
      } else if (next) {
        if (lastConnected && next !== lastConnected) {
          // A distinct gateway can represent a different data source. Never
          // publish the previous client's snapshot while its replacement loads.
          client.clearSnapshot();
          if (isMetre()) {
            announce();
          }
        }
        lastConnected = next;
        schedule();
      }
    },
    refresh,
    dispose() {
      disposed = true;
      teardown();
    },
  };
}
