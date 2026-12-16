/**
 * K8-1 thread-events boot: wires the already-migrated ThreadEventsClient
 * (./thread-events-client.ts, #142) in place of laolao-thread-events.js. The
 * client is reused as is for cursors, replay (thread.events.replay, falling
 * back to pinkie.thread.events), dedupe and the bounded window; this file only
 * supplies the ports and the injection's DOM / bridge half.
 *
 * Publishes `Pinkie.threadEvents` with the injection's shape (formatSessionReplaced,
 * getState, timelineEntries, ingest, sync, renderChatNotices) plus `dispose()`.
 * laolao-metre-board-data.js reads `timelineEntries()` and
 * `getState().synchronized`, so both keep the injection's shapes:
 * - replacement entries are derived from the retained window, reading the
 *   reason from `envelope.payload` (where the gateway puts it, see
 *   src/gateway/thread-events.ts SessionReplacedPayload); unknown reasons give
 *   no entry, as before. The client's own `notices` read a top-level
 *   `envelope.reason` and are not used here;
 * - `pinkie:thread-events-updated` carries `{threadId, mode, cursor, count}`,
 *   mode `live` for a live envelope, `delta` / `snapshot` for a replay.
 *
 * Same hooks as the injection: `pinkie:gateway-event` (thread.event),
 * `pinkie:sidebar-gateway-lost` / `-ready`, `pinkie:gateway-reconnected`,
 * `pinkie:run-view`, `pinkie:session-selected`, and one sync at install when
 * a session and the gateway are there. No timers, no observers, no new
 * `window.__*` global; `__laolaoSidebar.gwRequest` and `__pinkieRunStatus` are
 * read lazily, never written.
 *
 * Inert when `Pinkie.threadEvents` is already there. main.ts runs before the
 * injection (a `defer` script after the app module), whose own
 * `if (NS.threadEvents) return;` makes it yield to this one.
 */
import {
  ThreadEventsClient,
  formatSessionReplaced as copyFor,
  type ThreadEventEnvelope,
} from "./thread-events-client.ts";

const SIDEBAR_KEY = "__laolaoSidebar";
const RUN_STATUS_KEY = "__pinkieRunStatus";
const NO_GATEWAY = "offline";
const REASONS = new Set(["compaction", "midnight_rollover", "new_session"]);

export type SessionReplacedInfo = {
  reason: string;
  label: string;
  text: string;
  previousSessionKey: string;
  newSessionKey: string;
};

export type SessionReplacementEntry = SessionReplacedInfo & {
  id: string;
  sequence: number;
  at: number;
  kind: "session_replaced";
};

export type ThreadEventsLegacyState = {
  threadId: string;
  cursor: number | null;
  synchronized: boolean;
  online: boolean;
  lastMode: string;
  lastSyncAt?: number;
  events: ThreadEventEnvelope[];
  sessionReplacements: SessionReplacementEntry[];
};

/** Public shape of `Pinkie.threadEvents`. */
export type ThreadEventsBridge = Readonly<{
  formatSessionReplaced: (payload: unknown) => SessionReplacedInfo | null;
  getState: (threadId?: unknown) => ThreadEventsLegacyState;
  timelineEntries: (threadId?: unknown) => SessionReplacementEntry[];
  ingest: (envelope: unknown) => boolean;
  sync: (threadId?: unknown) => Promise<ThreadEventsLegacyState | null>;
  renderChatNotices: (threadId: string) => void;
  dispose: () => void;
}>;

type AnyRecord = Record<string, unknown>;
type GwRequest = (method: string, params: unknown, timeout?: number) => Promise<unknown>;

const asObject = (value: unknown): AnyRecord | null =>
  value && typeof value === "object" ? (value as AnyRecord) : null;
const str = (value: unknown): string => (typeof value === "string" ? value : "");
const keyOf = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

/** The injection's formatSessionReplaced(payload): null for anything but the three reasons. */
export function formatSessionReplaced(payload: unknown): SessionReplacedInfo | null {
  const record = asObject(payload);
  if (!record) {
    return null;
  }
  const reason = str(record.reason);
  if (!REASONS.has(reason)) {
    return null;
  }
  const copy = copyFor(reason);
  return {
    reason,
    label: copy.label,
    text: copy.text,
    previousSessionKey: str(record.previousSessionKey),
    newSessionKey: str(record.newSessionKey),
  };
}

export function installThreadEvents(win: Window = window): ThreadEventsBridge | null {
  const target = win as unknown as AnyRecord;
  const doc = win.document;
  const existing = target.Pinkie;
  if (!doc || (existing != null && typeof existing !== "object")) {
    return null;
  }
  if (existing && Object.hasOwn(existing, "threadEvents")) {
    return null;
  }
  const pinkie = (existing as AnyRecord | undefined) ?? {};
  if (pinkie !== existing) {
    target.Pinkie = pinkie;
  }

  const sidebarRequest = (): GwRequest | null => {
    const sidebar = asObject(target[SIDEBAR_KEY]);
    const fn = sidebar?.gwRequest;
    return typeof fn === "function" ? (fn as GwRequest).bind(sidebar) : null;
  };
  const connOnline = (): boolean => {
    const status = asObject(target[RUN_STATUS_KEY]);
    const conn = asObject(asObject(status?.state)?.conn);
    return conn?.online !== false;
  };
  const currentSessionKey = (): string => {
    try {
      const routed = new URLSearchParams(String(win.location?.search ?? "")).get("session") ?? "";
      if (routed.trim()) {
        return routed.trim();
      }
    } catch {
      // Fall through to the pane / sidebar, as the injection did.
    }
    const pane = doc.querySelector("openclaw-chat-pane") as (Element & { state?: unknown }) | null;
    const paneKey = keyOf(asObject(pane?.state)?.sessionKey);
    if (paneKey) {
      return paneKey;
    }
    const row = doc.querySelector(
      ".sidebar-recent-session--active[data-session-key]",
    ) as HTMLElement | null;
    return row?.dataset.sessionKey?.trim() ?? "";
  };

  let online = true;
  let live = false;
  // markOffline() clears `synchronized` for the open thread until its next replay.
  const desynced = new Set<string>();

  function replacementEntries(threadId: string): SessionReplacementEntry[] {
    const out: SessionReplacementEntry[] = [];
    for (const envelope of client.getState(threadId).events) {
      if (envelope.kind !== "session_replaced") {
        continue;
      }
      const info = formatSessionReplaced(envelope.payload);
      if (!info) {
        continue;
      }
      out.push({
        id: str(envelope.id),
        sequence: envelope.sequence,
        at: typeof envelope.at === "number" && envelope.at ? envelope.at : 0,
        kind: "session_replaced",
        ...info,
      });
    }
    return out;
  }

  function renderChatNotices(threadId: string): void {
    if (!threadId || threadId !== currentSessionKey()) {
      return;
    }
    const hosts = Array.from(doc.querySelectorAll<HTMLElement>("[data-pinkie-compaction]"));
    // The route can change before its keyed chat host mounts. Never redraw the
    // previous session's slot; the new host requests a redraw when it mounts.
    const host =
      hosts.find((node) => node.dataset.pinkieCompaction === threadId) ??
      hosts.find((node) => !node.dataset.pinkieCompaction) ??
      (hosts.length === 0 ? doc.querySelector(".chat-thread") : null);
    if (!host) {
      return;
    }
    const items = replacementEntries(threadId);
    const existingBox = host.querySelector<HTMLElement>(".pk-thread-notices");
    if (!items.length) {
      existingBox?.remove();
      return;
    }
    let box = existingBox;
    if (!box) {
      box = doc.createElement("div");
      box.className = "pk-thread-notices";
      box.setAttribute("aria-live", "polite");
      host.append(box);
    }
    box.dataset.threadId = threadId;
    const rows = items.map((item) => {
      const row = doc.createElement("div");
      row.className = "pk-thread-notice";
      row.setAttribute("role", "status");
      row.dataset.threadSeq = String(item.sequence);
      row.dataset.eventId = item.id;
      row.dataset.eventKind = "session_replaced";
      row.dataset.replaceReason = item.reason;
      row.dataset.prevSession = item.previousSessionKey;
      row.dataset.newSession = item.newSessionKey;
      const label = doc.createElement("b");
      label.textContent = item.label;
      const text = doc.createElement("span");
      text.textContent = item.text;
      row.append(label, text);
      return row;
    });
    box.replaceChildren(...rows);
  }

  const client = new ThreadEventsClient({
    rpc: {
      request: (method, params, timeoutMs) => {
        const rpc = sidebarRequest();
        return rpc ? rpc(method, params, timeoutMs) : Promise.reject(new Error(NO_GATEWAY));
      },
    },
    bus: {
      emit: (event) => {
        if (event.type !== "updated") {
          return;
        }
        const { threadId, cursor, count } = event.detail;
        const mode = live ? "live" : event.detail.mode;
        if (!live) {
          desynced.delete(threadId);
        }
        renderChatNotices(threadId);
        win.dispatchEvent(
          new CustomEvent("pinkie:thread-events-updated", {
            detail: { threadId, mode, cursor, count },
          }),
        );
      },
    },
  });

  function getState(threadId: unknown = currentSessionKey()): ThreadEventsLegacyState {
    const key = keyOf(threadId);
    if (!key) {
      return {
        threadId: "",
        cursor: null,
        synchronized: false,
        online,
        lastMode: "",
        events: [],
        sessionReplacements: [],
      };
    }
    const state = client.getState(key);
    return {
      threadId: key,
      cursor: state.cursor,
      synchronized: state.synchronized && !desynced.has(key),
      online,
      lastMode: state.lastMode ?? "",
      lastSyncAt: state.lastSyncAt ?? 0,
      events: [...state.events],
      sessionReplacements: replacementEntries(key),
    };
  }

  async function sync(
    threadId: unknown = currentSessionKey(),
  ): Promise<ThreadEventsLegacyState | null> {
    const key = keyOf(threadId);
    if (!key) {
      return null;
    }
    const state = await client.sync(key);
    return state ? getState(key) : null;
  }

  function ingest(envelope: unknown): boolean {
    live = true;
    try {
      return client.ingest(envelope as ThreadEventEnvelope);
    } finally {
      live = false;
    }
  }

  function markOffline(): void {
    online = false;
    const key = currentSessionKey();
    if (key && client.getState(key).synchronized) {
      desynced.add(key);
    }
  }

  function markOnlineAndSync(): void {
    online = true;
    const key = currentSessionKey();
    if (key) {
      void sync(key);
    }
  }

  const onGatewayEvent = (event: Event): void => {
    const detail = asObject((event as CustomEvent).detail);
    if (detail?.event === "thread.event" && detail.payload) {
      ingest(detail.payload);
    }
  };
  const onRunView = (): void => {
    const nowOnline = connOnline();
    if (!nowOnline && online) {
      markOffline();
    } else if (nowOnline && !online) {
      markOnlineAndSync();
    }
  };
  const onSessionSelected = (): void => {
    const key = currentSessionKey();
    if (key) {
      renderChatNotices(key);
      void sync(key);
    }
  };
  const listeners: Array<[string, EventListener]> = [
    ["pinkie:gateway-event", onGatewayEvent],
    ["pinkie:sidebar-gateway-lost", markOffline],
    ["pinkie:sidebar-gateway-ready", markOnlineAndSync],
    ["pinkie:gateway-reconnected", markOnlineAndSync],
    ["pinkie:run-view", onRunView],
    ["pinkie:session-selected", onSessionSelected],
  ];
  for (const [name, fn] of listeners) {
    win.addEventListener(name, fn);
  }

  online = connOnline();
  const initialKey = currentSessionKey();
  if (initialKey && online && sidebarRequest()) {
    void sync(initialKey);
  }

  const bridge: ThreadEventsBridge = Object.freeze({
    formatSessionReplaced,
    getState,
    timelineEntries: (threadId: unknown = currentSessionKey()) => {
      const key = keyOf(threadId);
      return key ? replacementEntries(key) : [];
    },
    ingest,
    sync,
    renderChatNotices,
    dispose: () => {
      for (const [name, fn] of listeners) {
        win.removeEventListener(name, fn);
      }
      client.dispose();
      desynced.clear();
      if (pinkie.threadEvents === bridge) {
        delete pinkie.threadEvents;
      }
    },
  });
  pinkie.threadEvents = bridge;
  return bridge;
}
