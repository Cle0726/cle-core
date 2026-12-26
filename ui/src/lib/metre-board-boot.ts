import { createBoardPanel, type BoardPanelStaleReason } from "./metre-board-data/board-panel.ts";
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
import type { MetreBoardApi } from "./metre-board/metre-board.ts";

export const METRE_BOARD_STATE_EVENT = "pinkie:metre-board-state";
const LEGACY = ["_", "_pinkieMetreBoardData"].join("");
const SESSION_SELECTED = "pinkie:session-selected";
/** Both trigger a fetch, but only while the score panel is open (see `isBoardOpen`). */
const REFRESH_EVENTS = [
  "pinkie:run-view",
  "pinkie:metre-board-open",
  "pinkie:sidebar-gateway-ready",
] as const;
const BOARD_OPEN_ATTR = "data-metre-board";
const REFRESH_DEBOUNCE_MS = 400;
const PANEL_REFRESH_INTERVAL_MS = 1000;
const PANEL_SLOW_READ_MS = 8000;
const PANEL_SLOW_UPDATE_MS = 5000;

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
  let panelData: (Record<string, unknown> & MetreBoardLegacyData) | null = null;
  let panelStale = false;
  let panelLost = false;
  let panelFlight: Promise<void> | null = null;
  let panelReadAt = -Infinity;
  let panelAcceptedAt: number | null = null;
  type SlowRead = { timer: ReturnType<typeof setTimeout> | 0 };
  let panelSlowRead: SlowRead | null = null;
  let panelAgain = false;
  let panelWatch: ReturnType<typeof setTimeout> | 0 = 0;
  const sessionKey = () => {
    try {
      const key = new URL(doc.location.href).searchParams.get("session") || "";
      return key.startsWith("agent:metre:") ? key : "";
    } catch {
      return "";
    }
  };
  const connOnline = () =>
    (target["__pinkieRunStatus"] as { state?: { conn?: { online?: boolean } } } | undefined)?.state
      ?.conn?.online !== false;
  const host = () => target["__pinkieMetreBoard"] as MetreBoardApi | undefined;
  const shell = () =>
    target["__laolaoSidebar"] as
      | { navigateSession?(key: string): void; toast?(text: string): void }
      | undefined;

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

  const panel = createBoardPanel({
    document: doc,
    host,
    request: (method, params, timeout = 8000) => rpc.request(method, params, timeout),
    current: (key) =>
      !disposed &&
      !yieldedToLegacy() &&
      isMetre() &&
      isBoardOpen() &&
      host()?.isOpen === true &&
      key === sessionKey(),
    refresh: () => schedule(0),
    navigate: (key) => shell()?.navigateSession?.(key),
    openFile: (path) => {
      void (
        target["__pinkieWorkbench"] as
          | { open?(path: string, options: { pinned: boolean }): unknown }
          | undefined
      )?.open?.(path, { pinned: true });
    },
    toast: (message) => shell()?.toast?.(message),
    timelineEntries: (key) =>
      (
        target.Pinkie as { threadEvents?: { timelineEntries?(key: string): unknown[] } } | undefined
      )?.threadEvents?.timelineEntries?.(key) || [],
  });
  // A slow timer belongs to one read, not just its session key. A previous
  // request settling after session selection/reconnect cannot cancel the new
  // owner's timer or clear its notice.
  const stopSlowRead = (read = panelSlowRead) => {
    if (!read || panelSlowRead !== read) {
      return;
    }
    if (read.timer) {
      target.clearTimeout(read.timer);
    }
    panelSlowRead = null;
    panel.clearSlowRead();
  };
  // Keep the last accepted data visible, but label an RPC failure differently
  // from a real connection loss. An initial failure has no snapshot to dim.
  const markPanelStale = (reason: BoardPanelStaleReason) => {
    const key = sessionKey();
    if (!key || !host()?.isOpen || !isMetre() || !isBoardOpen() || yieldedToLegacy()) {
      return;
    }
    stopSlowRead();
    panelStale = true;
    panelLost = reason === "lost";
    if (panelData) {
      panel.paint(key, panelData, reason);
    } else {
      panel.showUnavailable(reason);
    }
  };
  async function refreshPanel(): Promise<void> {
    const key = sessionKey(),
      requested = generation;
    if (!key) {
      panel.reset("先在首页发一句话", "先打开 Metre 会话");
      return;
    }
    if (panelFlight) {
      return panelFlight;
    }
    // Render the live loading/rest state before the first request. The host
    // skeleton is only for boot without a data controller. Reopening a board
    // with an accepted snapshot or stale notice must leave that frame intact.
    if (!panelData && !panelStale) {
      panel.reset();
    }
    const owned = () =>
      !disposed &&
      requested === generation &&
      !yieldedToLegacy() &&
      isMetre() &&
      isBoardOpen() &&
      host()?.isOpen === true &&
      key === sessionKey();
    panelReadAt = now();
    const startedAt = panelReadAt;
    stopSlowRead();
    const read: SlowRead = { timer: 0 };
    panelSlowRead = read;
    const slowTick = () => {
      read.timer = 0;
      if (panelSlowRead !== read) {
        return;
      }
      if (!owned() || panelStale) {
        stopSlowRead(read);
        return;
      }
      const readNow = now();
      const seconds = (since: number) => Math.max(0, Math.round((readNow - since) / 1000));
      panel.showSlowRead(
        key,
        seconds(startedAt),
        panelAcceptedAt === null ? null : seconds(panelAcceptedAt),
      );
      if (panelSlowRead === read) {
        read.timer = target.setTimeout(slowTick, PANEL_SLOW_UPDATE_MS);
      }
    };
    if (!panelStale) {
      read.timer = target.setTimeout(slowTick, PANEL_SLOW_READ_MS);
    }
    const work = (async () => {
      try {
        const raw = await rpc.request("pinkie.metre.board", { sessionKey: key }, 45000);
        // The separate memory read is not part of the 45s board-read notice.
        stopSlowRead(read);
        if (!owned()) {
          return;
        }
        if (
          !raw ||
          typeof raw !== "object" ||
          (raw as Record<string, unknown>).ok === false ||
          !Array.isArray((raw as Record<string, unknown>).sessions)
        ) {
          throw new Error("invalid board");
        }
        panelData = raw as Record<string, unknown> & MetreBoardLegacyData;
        panelAcceptedAt = now();
        panelStale = false;
        panelLost = false;
        panel.paint(key, panelData);
        target.dispatchEvent(new CustomEvent("pinkie:metre-board-data"));
        if (owned()) {
          const events = (
            target.Pinkie as
              | {
                  threadEvents?: {
                    getState?(key: string): { synchronized?: boolean };
                    sync?(key: string): Promise<unknown>;
                  };
                }
              | undefined
          )?.threadEvents;
          if (!events?.getState?.(key)?.synchronized) {
            void events?.sync?.(key)?.catch(() => {});
          }
          await panel.fillMemory(key);
        }
      } catch (error) {
        stopSlowRead(read);
        if (!owned()) {
          return;
        }
        markPanelStale(
          !connOnline()
            ? "lost"
            : /timeout|timed out/i.test(error instanceof Error ? error.message : String(error))
              ? "timeout"
              : "error",
        );
      } finally {
        stopSlowRead(read);
        if (owned()) {
          if (panelWatch) {
            target.clearTimeout(panelWatch);
          }
          if (
            panelStale ||
            Boolean(
              (panelData?.overview as { parentRunning?: boolean } | undefined)?.parentRunning,
            ) ||
            Number((panelData?.overview as { running?: number } | undefined)?.running) > 0 ||
            panelData?.sessions.some((s) => s.status === "running" || s.status === "queued")
          ) {
            panelWatch = target.setTimeout(() => {
              panelWatch = 0;
              schedule(0);
            }, 20000);
          }
        }
      }
    })();
    panelFlight = work;
    await work;
    if (panelFlight === work) {
      panelFlight = null;
      if (panelAgain) {
        panelAgain = false;
        schedule();
      }
    }
  }
  const clearPanel = () => {
    stopSlowRead();
    panel.invalidate();
    panelFlight = null;
    panelAgain = false;
    panelReadAt = -Infinity;
    panelData = null;
    panelAcceptedAt = null;
    panelStale = false;
    panelLost = false;
    if (panelWatch) {
      target.clearTimeout(panelWatch);
    }
    panelWatch = 0;
    if (isBoardOpen() && host()) {
      panel.reset();
    }
  };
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
    if (
      disposed ||
      !isMetre() ||
      !isBoardOpen() ||
      (host() && !host()?.isOpen) ||
      yieldedToLegacy()
    ) {
      return;
    }
    if (!gateway) {
      client.markDisconnected();
      markPanelStale("lost");
      announce();
      return;
    }
    const requestedGeneration = generation;
    const richPanel = host();
    if (richPanel?.isOpen && panelFlight) {
      panelAgain = true;
      return panelFlight;
    }
    const rich = richPanel?.isOpen ? refreshPanel() : null;
    const result = await client.fetchSnapshot();
    // The legacy injection may have taken over (DOMContentLoaded) while the fetch was in flight.
    if (!disposed && requestedGeneration === generation && !yieldedToLegacy()) {
      announce();
      // The RPC client stores only the initiating caller's parsed snapshot; coalesced
      // callers parse their own copies. Notify the retained data consumers only after
      // the accepted snapshot is published and still belongs to our bridge. Native
      // state listeners may synchronously change selection or dispose this boot.
      if (
        !richPanel &&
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
    await rich;
  }

  const schedule = (delay?: number): void => {
    if (timer || disposed || yielded || (host() && (!isMetre() || !isBoardOpen()))) {
      return;
    }
    const wait =
      delay ??
      (host()
        ? Math.max(0, PANEL_REFRESH_INTERVAL_MS - (now() - panelReadAt))
        : REFRESH_DEBOUNCE_MS);
    timer = target.setTimeout(() => {
      timer = 0;
      void refresh();
    }, wait);
  };
  let badgeAt = -Infinity;
  const onGatewayEvent: EventListener = (event) => {
    if (!host() || !isMetre() || yieldedToLegacy()) {
      return;
    }
    if (isBoardOpen()) {
      schedule();
      return;
    }
    const detail = (
      event as CustomEvent<{
        event?: string;
        payload?: { stream?: string; data?: { phase?: string; name?: string; toolName?: string } };
      }>
    ).detail;
    const data = detail?.payload?.data;
    const eligible =
      detail?.event === "sessions.changed" ||
      (detail?.payload?.stream === "lifecycle" && /^(end|error)$/.test(data?.phase || "")) ||
      (detail?.payload?.stream === "tool" &&
        data?.phase === "result" &&
        (data.name || data.toolName) === "ask_user");
    const key = sessionKey(),
      requested = generation;
    if (!eligible || !key || !gateway || now() - badgeAt < 5000) {
      return;
    }
    badgeAt = now();
    void rpc
      .request("pinkie.metre.board", { sessionKey: key }, 8000)
      .then((raw) => {
        const result = raw as { ok?: boolean; pending?: unknown[] };
        if (
          result?.ok !== false &&
          Array.isArray(result?.pending) &&
          !disposed &&
          !yieldedToLegacy() &&
          requested === generation &&
          key === sessionKey() &&
          !isBoardOpen()
        ) {
          panel.badge(result.pending.length);
        }
      })
      .catch(() => {});
  };
  const onEvent: EventListener = (event) => {
    // The rich board follows the legacy policy: regular run-view notifications
    // are a connection signal, not data activity. Polling them repaints an idle
    // board repeatedly and can also replace the user's focused draft.
    if (!host()) {
      schedule();
      return;
    }
    if (event.type === "pinkie:metre-board-open") {
      schedule(0);
      return;
    }
    if (event.type === "pinkie:sidebar-gateway-ready") {
      if (!panelData || panelStale) {
        schedule(0);
      }
      return;
    }
    const online = connOnline();
    if (isMetre() && isBoardOpen()) {
      if (panelStale && panelLost && online) {
        schedule(0);
      } else if (!panelLost && !online) {
        markPanelStale("lost");
      }
    }
  };
  const onThreadEvents: EventListener = () => {
    if (
      !disposed &&
      !yieldedToLegacy() &&
      host()?.isOpen &&
      isMetre() &&
      isBoardOpen() &&
      panelData &&
      !panelStale
    ) {
      panel.paint(sessionKey(), panelData);
    }
  };
  const onClosed: EventListener = () => {
    if (!host() || disposed || yieldedToLegacy()) {
      return;
    }
    generation++;
    stopSlowRead();
    panel.invalidate();
    panelFlight = null;
    panelAgain = false;
    panelReadAt = -Infinity;
    if (timer) {
      target.clearTimeout(timer);
      timer = 0;
    }
    if (panelWatch) {
      target.clearTimeout(panelWatch);
    }
    panelWatch = 0;
  };

  const onSessionSelected: EventListener = () => {
    if (disposed || yieldedToLegacy()) {
      return;
    }
    generation += 1;
    client.clearSnapshot();
    clearPanel();
    if (timer) {
      target.clearTimeout(timer);
      timer = 0;
    }
    panel.badge(0);
    badgeAt = -Infinity;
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
        if (panelData) {
          return panelData;
        }
        const snapshot = client.getViewState().snapshot;
        if (snapshot !== lastSnapshot) {
          lastSnapshot = snapshot;
          projected = snapshot ? projectLegacyData(snapshot) : null;
        }
        return projected;
      },
      get stale() {
        if (disposed || yielded) {
          return false;
        }
        // The rich board and the compact snapshot use independent RPCs. Only
        // the read that owns the visible board may dim it or mark its data stale.
        if ((host()?.isOpen && isBoardOpen() && Boolean(sessionKey())) || panelData || panelStale) {
          return panelStale;
        }
        const { status } = client.getViewState();
        return status === "stale" || status === "error";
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
    stopSlowRead();
    if (panelWatch) {
      target.clearTimeout(panelWatch);
    }
    panelWatch = 0;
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
    target.removeEventListener("pinkie:gateway-event", onGatewayEvent);
    target.removeEventListener("pinkie:metre-board-closed", onClosed);
    target.removeEventListener("pinkie:thread-events-updated", onThreadEvents);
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
    if (host()?.isOpen && isMetre() && isBoardOpen()) {
      schedule(0);
    }
  };
  for (const type of REFRESH_EVENTS) {
    target.addEventListener(type, onEvent);
  }
  target.addEventListener(SESSION_SELECTED, onSessionSelected);
  target.addEventListener("pinkie:gateway-event", onGatewayEvent);
  target.addEventListener("pinkie:metre-board-closed", onClosed);
  target.addEventListener("pinkie:thread-events-updated", onThreadEvents);
  if (doc.readyState === "complete") {
    claimBridge();
    if (host()?.isOpen && isMetre() && isBoardOpen()) {
      schedule(0);
    }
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
      stopSlowRead();
      if (was && !next) {
        // Keep stale data across an ordinary disconnect from the same client,
        // but invalidate pending reads even if another mode is visible.
        client.markDisconnected();
        if (panelData) {
          // A closed rich board still exposes its last accepted data through the
          // compatibility bridge; mark that data stale until a successful read.
          panelStale = true;
          panelLost = true;
        }
        panelFlight = null;
        panelAgain = false;
        panelReadAt = -Infinity;
        panel.invalidate();
        markPanelStale("lost");
        if (isMetre()) {
          announce();
        }
      } else if (next) {
        if (lastConnected && next !== lastConnected) {
          // A distinct gateway can represent a different data source. Never
          // publish the previous client's snapshot while its replacement loads.
          client.clearSnapshot();
          clearPanel();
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
