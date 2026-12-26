import { createObserver, poll } from "../../lib/dom-watch/dom-watch.ts";
import { createMessageFailureController } from "./message-actions-failure.ts";
/**
 * K6-6 message-actions compat bridge: the native `window.__pinkieMessageActions`.
 *
 * Shape and behavior match the legacy laolao-message-actions.js export
 * (`Object.freeze({plainText, historyItem, reloadHistory, paint, failureSay})`).
 * Seven not-yet-migrated injections read it: laolao-artifacts, -chat-usage,
 * -metre-backstage, -metre-cite, -metre-files, -metre-preview, -session-tools
 * and -side-by-side use `historyItem`, `reloadHistory` and `paint`; the other
 * two members are kept so the object is a drop-in.
 *
 * Coexistence: the legacy file starts with `if (window.__pinkieMessageActions)
 * return;`, so a native object published first would switch off the whole
 * injection (including its failure card).
 * The entry module and the legacy `<script defer>` injections share one
 * deferred queue and run in document order, the module first, when
 * readyState is already "interactive". So the decision waits for
 * DOMContentLoaded (window load as the fallback), by which time every
 * deferred injection has run: when the legacy object is there the native
 * bridge stays inert and never overwrites it; when it is not, the native one
 * is installed once (a second start is a no-op).
 *
 * The action rows themselves are already native (chat-message.ts /
 * message-actions-view.ts, K6-6). `reloadHistory` reloads through the pane's
 * own loadChatHistory; the pane refreshes variants and ratings when its
 * history changes (chat-pane.ts updated()). `paint` re-renders the panes.
 */
import {
  agentIdFromSessionKey,
  entryIdOf,
  isChatPaneBusy,
  markdownToPlainText,
  matchHistoryItem,
} from "./message-actions-helpers.ts";

export const MESSAGE_ACTIONS_KEY = "__pinkieMessageActions";
const PANE_SELECTOR = "openclaw-chat-pane";
const MOTION_KEY = "__pinkieMotion";

/** Live owner and capability dependencies for the assistant-row render guard.
 * A bridge repaint can happen without any history/model/runtime revision change.
 * Include the starter identities too so a replacement owner cannot leave stale
 * action callbacks on an otherwise unchanged transcript.
 */
export function messageActionsSideBySideRenderKey(): readonly unknown[] {
  const value = (globalThis as { Pinkie?: { sideBySide?: unknown } }).Pinkie?.sideBySide;
  const owner =
    value && typeof value === "object"
      ? (value as {
          supported?: () => boolean | undefined;
          start?: unknown;
          startComparison?: unknown;
        })
      : null;
  return [owner, owner?.supported?.() !== false, owner?.start, owner?.startComparison];
}

const trailingDigit = (at: string) => (/\d$/.test(at) ? " " : "");

/** Failure-card wording by failure kind, verbatim from the injection's FAILURE_SAY. */
export const FAILURE_SAY = Object.freeze({
  account: (m: string, at?: string) =>
    at
      ? `「${m}」的额度用完了，${at}${trailingDigit(at)}恢复。急的话先换一个模型。`
      : `「${m}」现在用不了：模型那边没有可用的账号（或额度用完了），等多久都不会好。`,
  key: (m: string) => `「${m}」现在用不了：模型的密钥不对或过期了。`,
  missing: (m: string) => `「${m}」现在用不了：模型那边找不到这个模型。`,
  busy: (m: string, at?: string) =>
    `「${m}」那边正忙，排队的人太多，${at ? at + trailingDigit(at) + "再发就好" : "过一会儿再发就好"}。`,
  timeout: (m: string) => `「${m}」太久没回话，这一轮先停下了。`,
  network: () => "网络断了一下，碧琪没够着模型。看看网络或代理，再发一次。",
  down: (m: string) => `「${m}」那边出了故障，这次没回出来。`,
  other: (m: string) => `「${m}」这次没能完成回复。`,
});

export type MessageActionsBridge = Readonly<{
  plainText: (markdown: unknown) => string;
  historyItem: typeof matchHistoryItem;
  reloadHistory: (pane: unknown, key: unknown, focusId?: unknown) => Promise<void>;
  paint: () => void;
  failureSay: typeof FAILURE_SAY;
}>;

type PaneState = {
  sessionKey?: unknown;
  currentSessionId?: string;
  chatMessages?: unknown;
  connected?: boolean;
  client?: { request?: unknown } | null;
  chatHistoryPagination?: unknown;
  chatRunId?: unknown;
  chatSending?: unknown;
  chatStream?: unknown;
  chatLoading?: boolean;
};
type PaneLike = {
  state?: PaneState;
  attachmentSessionGeneration?: number;
  connectionGeneration?: number;
  isConnected?: boolean;
  requestUpdate?: () => void;
  querySelectorAll?: (selector: string) => ArrayLike<Element>;
};

export type MessageActionsBridgeTarget = Record<string, unknown> & {
  document?: Document;
  addEventListener?: (
    type: string,
    listener: () => void,
    options?: AddEventListenerOptions,
  ) => void;
  requestAnimationFrame?: (callback: FrameRequestCallback) => number;
};

export type MessageActionsBridgeDeps = {
  /** Reloads the pane's history in place (default: chat-history.ts loadChatHistory). */
  loadHistory?: (state: PaneState) => Promise<unknown>;
};

type MessageActionsRequest = (method: string, params: Record<string, unknown>) => Promise<unknown>;
type SidebarMetadata = { variants: unknown; feedback: unknown };
type MetadataCommit = (snapshot: SidebarMetadata, current: () => boolean) => Promise<void>;
type MetadataBegin = (key: string) => MetadataCommit;
const metadataRefreshers = new WeakMap<object, MetadataBegin>();

function validSidebarMetadata(snapshot: SidebarMetadata, key: string): boolean {
  const v = snapshot.variants as { ok?: unknown; items?: unknown; key?: unknown } | null;
  const r = snapshot.feedback as { ok?: unknown; ratings?: unknown; key?: unknown } | null;
  return (
    v?.ok === true &&
    (v.key === undefined || v.key === key) &&
    Array.isArray(v.items) &&
    v.items.every(
      (item) =>
        item &&
        typeof item.entryId === "string" &&
        Number.isInteger(item.index) &&
        Number.isInteger(item.total) &&
        item.index >= 1 &&
        item.total >= item.index &&
        Array.isArray(item.siblings) &&
        item.siblings.every((id: unknown) => typeof id === "string"),
    ) &&
    r?.ok === true &&
    (r.key === undefined || r.key === key) &&
    r.ratings !== null &&
    typeof r.ratings === "object" &&
    !Array.isArray(r.ratings) &&
    Object.values(r.ratings).every((rating) => typeof rating === "string")
  );
}

/**
 * Feed a fully validated, already-read sidebar metadata snapshot into the
 * existing pane runtime's normal refresh. The preload lives only during the
 * synchronous invocation of refresh(), which issues exactly two reads before
 * its first await. Never give any mutation a sidebar transport.
 *
 * Native reads/writes (including settle) invalidate a pending sidebar snapshot.
 * In particular a confirmed feedback write may be newer than the sidebar
 * response even if it has the same entry ID. Do not overwrite it or interfere
 * with the runtime's existing optimistic-rating/refresh-sequence rules.
 */
export function createMessageActionsMetadataTransport(nativeRequest: MessageActionsRequest) {
  let revision = 0;
  let inFlight = 0;
  let preload: { key: string; values: Map<string, unknown> } | null = null;
  const request: MessageActionsRequest = (method, params) => {
    const scope = preload;
    if (scope && params.key === scope.key && scope.values.has(method)) {
      const value = scope.values.get(method);
      scope.values.delete(method);
      return Promise.resolve(value);
    }
    revision++;
    inFlight++;
    const settle = () => {
      inFlight--;
      revision++;
    };
    try {
      return nativeRequest(method, params).finally(settle);
    } catch (error) {
      settle();
      return Promise.reject(error);
    }
  };
  function attach(pane: object, refresh: () => Promise<void>) {
    const begin: MetadataBegin = (key) => {
      const atStart = revision;
      return async (snapshot, current) => {
        if (
          revision !== atStart ||
          inFlight !== 0 ||
          metadataRefreshers.get(pane) !== begin ||
          !current() ||
          !validSidebarMetadata(snapshot, key)
        ) {
          return;
        }
        // No await between the final lease fence and the runtime dispatch.
        preload = {
          key,
          values: new Map([
            ["pinkie.chat.variants", snapshot.variants],
            ["pinkie.feedback.get", snapshot.feedback],
          ]),
        };
        let refreshed: Promise<void>;
        try {
          refreshed = refresh();
        } finally {
          preload = null;
        }
        await refreshed;
      };
    };
    metadataRefreshers.set(pane, begin);
    return () => {
      if (metadataRefreshers.get(pane) === begin) {
        metadataRefreshers.delete(pane);
      }
    };
  }
  return { request, attach };
}

const defaultLoadHistory = async (state: PaneState) => {
  // Lazy: keeps the chat history module out of the entry chunk.
  const { loadChatHistory } = await import("./chat-history.ts");
  await loadChatHistory(state as Parameters<typeof loadChatHistory>[0]);
};

export function createMessageActionsBridge(
  target: MessageActionsBridgeTarget,
  deps: MessageActionsBridgeDeps = {},
): MessageActionsBridge {
  const loadHistory = deps.loadHistory ?? defaultLoadHistory;
  const nextFrame = (callback: FrameRequestCallback) =>
    typeof target.requestAnimationFrame === "function"
      ? target.requestAnimationFrame(callback)
      : setTimeout(() => callback(Date.now()), 16);

  const reloads = new WeakMap<PaneLike, number>();
  async function reloadHistory(pane: unknown, key: unknown, focusId: unknown = "") {
    const host = pane as PaneLike | null | undefined;
    const state = host?.state;
    if (!state || typeof key !== "string" || !key) {
      return;
    }
    if (!host) {
      return;
    }
    const lease = (reloads.get(host) ?? 0) + 1;
    reloads.set(host, lease);
    const client = state.client;
    const connected = state.connected;
    const sessionId = state.currentSessionId;
    const attachment = host.attachmentSessionGeneration;
    const connection = host.connectionGeneration;
    const wasAttached = host.isConnected === true;
    const route = target.document?.defaultView?.location.href;
    const current = () =>
      reloads.get(host) === lease &&
      host.state === state &&
      state.sessionKey === key &&
      state.client === client &&
      state.connected === connected &&
      state.currentSessionId === sessionId &&
      host.attachmentSessionGeneration === attachment &&
      host.connectionGeneration === connection &&
      (!wasAttached || host.isConnected === true) &&
      target.document?.defaultView?.location.href === route;
    if (!current()) {
      return;
    }
    const sidebar = target["__laolaoSidebar"] as
      | {
          gwRequest?: (
            method: string,
            params: Record<string, unknown>,
            timeout: number,
          ) => Promise<unknown>;
        }
      | undefined;
    const request = sidebar?.gwRequest;
    // A retained side-by-side owner can successfully adopt through its independent
    // sidebar during a pane client handoff. This is a read-only lease; never use
    // it to send, retry or mutate gateway state.
    const fallback = async () => {
      if (
        !current() ||
        !sidebar ||
        typeof request !== "function" ||
        isChatPaneBusy(state) ||
        state.chatLoading
      ) {
        return false;
      }
      const prior = state.chatMessages;
      const response = await request.call(
        sidebar,
        "chat.history",
        { sessionKey: key, limit: 200 },
        20_000,
      );
      const page = response as {
        messages?: unknown;
        sessionId?: unknown;
        sessionKey?: unknown;
      } | null;
      if (
        !current() ||
        target["__laolaoSidebar"] !== sidebar ||
        sidebar.gwRequest !== request ||
        isChatPaneBusy(state) ||
        state.chatLoading ||
        state.chatMessages !== prior ||
        !Array.isArray(page?.messages) ||
        (page.sessionKey !== undefined && page.sessionKey !== key) ||
        (sessionId && page.sessionId !== undefined && page.sessionId !== sessionId)
      ) {
        return false;
      }
      state.chatMessages = page.messages;
      delete state.chatHistoryPagination;
      const committedHistory = state.chatMessages;
      const commitMetadata = metadataRefreshers.get(host)?.(key);
      host.requestUpdate?.();
      if (commitMetadata) {
        const metadataCurrent = () =>
          current() &&
          target["__laolaoSidebar"] === sidebar &&
          sidebar.gwRequest === request &&
          !isChatPaneBusy(state) &&
          !state.chatLoading &&
          state.chatMessages === committedHistory;
        const read = (method: "pinkie.chat.variants" | "pinkie.feedback.get") =>
          Promise.resolve()
            .then(() => (metadataCurrent() ? request.call(sidebar, method, { key }, 20_000) : null))
            .catch(() => null);
        const [variants, feedback] = await Promise.all([
          read("pinkie.chat.variants"),
          read("pinkie.feedback.get"),
        ]);
        await commitMetadata({ variants, feedback }, metadataCurrent);
      }
      return true;
    };
    try {
      const nativeMissing =
        !deps.loadHistory && (!connected || typeof client?.request !== "function");
      if (nativeMissing) {
        await fallback();
      } else {
        try {
          await loadHistory(state);
          if (current()) {
            host.requestUpdate?.();
          }
        } catch {
          await fallback();
        }
      }
    } catch {
      // Same as the injection: a failed reload leaves the thread as it was.
    }
    if (!current()) {
      return;
    }
    const focus = typeof focusId === "string" ? focusId : "";
    if (!focus) {
      return;
    }
    nextFrame(() =>
      nextFrame(() => {
        if (!current()) {
          return;
        }
        const bubbles = Array.from(host?.querySelectorAll?.(".chat-bubble[data-message-id]") ?? []);
        const hit = bubbles.find(
          (node) =>
            entryIdOf(
              matchHistoryItem((node as HTMLElement).dataset?.messageId, state.chatMessages),
            ) === focus,
        );
        const reduce = Boolean((target[MOTION_KEY] as { reduce?: unknown } | undefined)?.reduce);
        hit?.scrollIntoView?.({ block: "center", behavior: reduce ? "auto" : "smooth" });
      }),
    );
  }

  let frame = false;
  function paint() {
    if (frame) {
      return;
    }
    frame = true;
    nextFrame(() => {
      frame = false;
      for (const pane of Array.from(target.document?.querySelectorAll(PANE_SELECTOR) ?? [])) {
        (pane as PaneLike).requestUpdate?.();
      }
    });
  }

  return Object.freeze({
    plainText: markdownToPlainText,
    historyItem: matchHistoryItem,
    reloadHistory,
    paint,
    failureSay: FAILURE_SAY,
  });
}

/**
 * Installs the native bridge now. Returns null when something (the legacy
 * injection, or an earlier start) already owns `__pinkieMessageActions`.
 */
export function startMessageActionsBridge(
  target: MessageActionsBridgeTarget = globalThis as unknown as MessageActionsBridgeTarget,
  deps: MessageActionsBridgeDeps = {},
): MessageActionsBridge | null {
  if (Object.hasOwn(target, MESSAGE_ACTIONS_KEY)) {
    return null;
  }
  const bridge = createMessageActionsBridge(target, deps);
  Object.defineProperty(target, MESSAGE_ACTIONS_KEY, {
    value: bridge,
    writable: false,
    enumerable: true,
    configurable: false,
  });
  // Unit-test target objects have no live window; the controller is tested independently.
  if (target === globalThis && target.document?.body) {
    const doc = target.document;
    const win = doc.defaultView;
    const request = (method: string, params: Record<string, unknown>, timeout: number) => {
      const sidebar = target["__laolaoSidebar"] as
        | {
            gwRequest?: (
              method: string,
              params: Record<string, unknown>,
              timeout: number,
            ) => Promise<unknown>;
          }
        | undefined;
      return sidebar?.gwRequest
        ? sidebar.gwRequest(method, params, timeout)
        : Promise.reject(new Error("网关未连接"));
    };
    let scheduled = false;
    let sideBySideKey = messageActionsSideBySideRenderKey();
    const schedule = () => {
      if (!scheduled) {
        scheduled = true;
        win?.requestAnimationFrame(() => {
          scheduled = false;
          // A late legacy owner can publish its bridge without triggering
          // message-actions.paint(). Reuse the existing lifecycle and refresh
          // the Lit rows only when their actual capability key changes.
          const nextKey = messageActionsSideBySideRenderKey();
          if (nextKey.some((part, i) => !Object.is(part, sideBySideKey[i]))) {
            sideBySideKey = nextKey;
            bridge.paint();
          }
          controller.paint();
        });
      }
    };
    const controller = createMessageFailureController({
      document: doc,
      request,
      async modelNames(key) {
        const catalog = target["__laolaoModelPickerCatalog"] as
          | {
              load(agentId: string): Promise<unknown>;
              present(models: unknown): Array<{ provider: string; id: string; name?: string }>;
            }
          | undefined;
        const models = catalog
          ? catalog.present(await catalog.load(agentIdFromSessionKey(key)))
          : [];
        return new Map(
          models.map((model) => [model.provider + "/" + model.id, model.name || model.id]),
        );
      },
      busy: (pane, key) =>
        isChatPaneBusy(pane.state) ||
        Boolean(
          (
            target.Pinkie as
              | {
                  sideBySide?: { active?: (key: string) => boolean };
                }
              | undefined
          )?.sideBySide?.active?.(key),
        ),
      say: (failure, model) =>
        (FAILURE_SAY[failure.kind as keyof typeof FAILURE_SAY] || FAILURE_SAY.other)(
          model,
          failure.resetText,
        ),
      reload: bridge.reloadHistory,
      schedule,
    });
    createObserver(schedule, { doc }).watch(doc.body, { childList: true, characterData: true });
    poll(schedule, 1500, {}, { doc });
    for (const event of ["pinkie:session-selected", "laolao:modechange", "popstate"]) {
      win?.addEventListener(event, () => {
        controller.invalidate();
        schedule();
      });
    }
    schedule();
  }
  return bridge;
}

/**
 * Boot entry. Only "complete" (every deferred script done) decides on the spot.
 * "loading" and "interactive" wait for DOMContentLoaded; window load covers a
 * call made after DOMContentLoaded while readyState is still "interactive".
 */
export function installMessageActionsBridge(
  target: MessageActionsBridgeTarget = globalThis as unknown as MessageActionsBridgeTarget,
): void {
  const doc = target.document;
  if (!doc) {
    return;
  }
  if (doc.readyState === "complete") {
    startMessageActionsBridge(target);
    return;
  }
  const start = () => void startMessageActionsBridge(target);
  doc.addEventListener("DOMContentLoaded", start, { once: true });
  target.addEventListener?.("load", start, { once: true });
}
