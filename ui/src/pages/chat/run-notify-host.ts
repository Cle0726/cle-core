/**
 * K6-15 native run-notify host adapter.
 *
 * Bridges the pure runtime controller to real components using only existing
 * Lit properties and declarative CSS -- no DOM observers, no `window.__*`
 * globals, no injected stylesheets, no notification permission prompt.
 *
 * - Publishes sidebar marks into a small shared store that `AppSidebar` reads
 *   as a Lit property (`@state`), so Lit re-renders rows on change instead of
 *   mutating attributes behind Lit's back.
 * - Publishes the title prefix into the same store; `AppHost` applies it to
 *   `document.title` from its existing render lifecycle.
 * - Delivers at most one system notification per finished run through the
 *   existing native bridges when present, otherwise through Web Notification
 *   when the user has already granted permission (never auto-prompts).
 */

import type { ApplicationContext } from "../../app/context.ts";
import type { ApplicationGateway } from "../../app/gateway.ts";
import { resolveSessionDisplayName } from "../../lib/session-display.ts";
import { RUN_NOTIFY_PREFS_KEY } from "./run-notify-ask.ts";
import {
  createRunNotifyController,
  type RunNotifyControllerApi,
  type RunNotifyMark,
  type RunNotifySnapshot,
} from "./run-notify-controller.ts";
import {
  onRunNotifyOwnerDecided,
  registerRunNotifyPane,
  runNotifyOwner,
  RUN_NOTIFY_GLOBAL,
  type RunNotifyGlobalTarget,
} from "./run-notify-global.ts";
import {
  readRunNotifyPrefs,
  takeNotifyPrefs,
  type NotifyPrefs,
  type RunNotifyOutcome,
  type RunNotifyPrefs,
} from "./run-notify-helpers.ts";

export type RunNotifyMarks = Readonly<Record<string, RunNotifyMark>>;

export type RunNotifyHostState = {
  marks: RunNotifyMarks;
  titlePrefix: string;
};

export type RunNotifyHostSubscription = () => void;

export type RunNotifyStore = {
  snapshot: () => RunNotifyHostState;
  subscribe: (listener: RunNotifyHostSubscription) => () => void;
  publish: (next: RunNotifySnapshot) => void;
  /** Reset per-gateway marks and pulse state. */
  reset: () => void;
  /** Sessions whose sidebar mark is pulsing right now (`data-pinkie-beat`). */
  beats: () => ReadonlySet<string>;
  /**
   * Pulse a running session's mark once (injection `beat()`): at most once per
   * 2 s per session, cleared after 300 ms. Shared by split panes, so one
   * gateway event seen by two panes pulses once. Returns true when it pulsed.
   */
  beat: (sessionKey: string, at: number) => boolean;
};

export type RunNotifyNotification = {
  sessionKey: string;
  title: string;
  body: string;
};

export type RunNotifyHost = {
  controller: RunNotifyControllerApi;
  store: RunNotifyStore;
  /** Feed one gateway event: the controller, then the running-mark beat. */
  handleGatewayEvent: RunNotifyControllerApi["handleGatewayEvent"];
  dispose: () => void;
};

export type RunNotifyHostOptions = {
  now?: () => number;
  isVisible?: () => boolean;
  getCurrentSession?: () => string;
  getSessionName?: (sessionKey: string) => string;
  prefs?: Partial<RunNotifyPrefs>;
  notifyPrefs?: { done?: boolean; waiting?: boolean };
  /** System-notification sink; defaults to native bridge / granted Web Notification. */
  deliver?: (notification: RunNotifyNotification) => void;
  /** Native window attention sink; defaults to the existing shell bridges. */
  nudge?: (kind: RunNotifyOutcome) => void;
  /** Clicking a web notification opens its session (injection `openSession`). */
  openSession?: (sessionKey: string) => void;
  onPrefsChange?: (prefs: RunNotifyPrefs) => void;
};

const EMPTY_STATE: RunNotifyHostState = { marks: {}, titlePrefix: "" };
const EMPTY_BEATS: ReadonlySet<string> = new Set();
const RUN_NOTIFY_BEAT_EVERY_MS = 2000;
const RUN_NOTIFY_BEAT_FOR_MS = 300;

/** True when the desktop shell delivers notifications itself (WKWebView / pywebview). */
export function hasNativeRunNotifier(): boolean {
  const globalScope = globalThis as unknown as Record<string, unknown>;
  const webkit = globalScope.webkit as { messageHandlers?: Record<string, unknown> } | undefined;
  const pywebview = globalScope.pywebview as { api?: { notify?: unknown } } | undefined;
  return (
    Boolean(webkit?.messageHandlers?.pinkieNotify) || typeof pywebview?.api?.notify === "function"
  );
}

function defaultDeliver(
  notification: RunNotifyNotification,
  openSession?: (sessionKey: string) => void,
): boolean {
  const globalScope = globalThis as unknown as Record<string, unknown>;
  const webkit = globalScope.webkit as
    | { messageHandlers?: Record<string, { postMessage?: (value: unknown) => void }> }
    | undefined;
  const native = webkit?.messageHandlers?.pinkieNotify;
  const postNative = native?.postMessage;
  if (postNative) {
    try {
      // WKWebView message handler, not window.postMessage: no targetOrigin.
      postNative({
        title: notification.title,
        body: notification.body,
        sessionKey: notification.sessionKey,
      });
      return true;
    } catch {
      // Fall through to the web notification path.
    }
  }
  const pywebview = globalScope.pywebview as
    | { api?: { notify?: (value: unknown) => void } }
    | undefined;
  if (typeof pywebview?.api?.notify === "function") {
    try {
      pywebview.api.notify({
        title: notification.title,
        body: notification.body,
        sessionKey: notification.sessionKey,
      });
      return true;
    } catch {
      // Fall through.
    }
  }
  const NotificationCtor = globalScope.Notification as
    | (new (
        title: string,
        options?: Record<string, unknown>,
      ) => {
        close?: () => void;
        addEventListener?: (type: string, listener: () => void) => void;
      })
    | undefined;
  if (
    !NotificationCtor ||
    (NotificationCtor as unknown as { permission?: string }).permission !== "granted"
  ) {
    return false;
  }
  try {
    const note = new NotificationCtor(notification.title, {
      body: notification.body,
      tag: `pinkie-run-${notification.sessionKey}`,
      icon: "laolao-pinkie-status-done.png",
    });
    // Clicking it focuses the window and opens that session, then closes the
    // notification (injection `note.onclick`).
    note.addEventListener?.("click", () => {
      try {
        (globalScope.focus as (() => void) | undefined)?.();
      } catch {
        // Ignore focus failures.
      }
      try {
        openSession?.(notification.sessionKey);
      } catch {
        // A failed navigation must not break the click.
      }
      try {
        note.close?.();
      } catch {
        // Already closed.
      }
    });
    return true;
  } catch {
    return false;
  }
}

function defaultNudge(kind: RunNotifyOutcome = "done"): void {
  const globalScope = globalThis as unknown as Record<string, unknown>;
  const webkit = globalScope.webkit as
    | { messageHandlers?: Record<string, { postMessage?: (value: unknown) => void }> }
    | undefined;
  const postNudge = webkit?.messageHandlers?.laolaoWindowControl?.postMessage;
  try {
    postNudge?.({
      action: "attention",
      kind,
    });
  } catch {
    // No shell bridge: silently skip the nudge.
  }
  const pywebview = globalScope.pywebview as
    | { api?: { request_attention?: (kind: string) => void } }
    | undefined;
  try {
    pywebview?.api?.request_attention?.(kind);
  } catch {
    // No shell bridge: silently skip the nudge.
  }
}

/** Creates one shared host store. Calls from multiple panes converge on it. */
export function createRunNotifyStore(
  timers: {
    setTimeout?: (fn: () => void, ms: number) => unknown;
  } = {},
): RunNotifyStore {
  const setTimeoutFn =
    timers.setTimeout ?? ((fn: () => void, ms: number) => globalThis.setTimeout(fn, ms));
  let state: RunNotifyHostState = EMPTY_STATE;
  let beating: ReadonlySet<string> = EMPTY_BEATS;
  const lastBeat = new Map<string, number>();
  const listeners = new Set<RunNotifyHostSubscription>();
  let generation = 0;
  const notify = () => {
    for (const listener of listeners) {
      listener();
    }
  };
  return {
    beats: () => beating,
    beat: (sessionKey: string, at: number) => {
      if (state.marks[sessionKey] !== "running") {
        return false;
      }
      const previous = lastBeat.get(sessionKey);
      if (previous !== undefined && at - previous < RUN_NOTIFY_BEAT_EVERY_MS) {
        return false;
      }
      lastBeat.set(sessionKey, at);
      if (lastBeat.size > 200) {
        const oldest: string | undefined = lastBeat.keys().next().value;
        if (oldest !== undefined) {
          lastBeat.delete(oldest);
        }
      }
      beating = new Set([...beating, sessionKey]);
      notify();
      const beatGeneration = generation;
      setTimeoutFn(() => {
        if (generation !== beatGeneration || !beating.has(sessionKey)) {
          return;
        }
        const next = new Set(beating);
        next.delete(sessionKey);
        beating = next.size ? next : EMPTY_BEATS;
        notify();
      }, RUN_NOTIFY_BEAT_FOR_MS);
      return true;
    },
    reset: () => {
      generation++;
      state = EMPTY_STATE;
      beating = EMPTY_BEATS;
      lastBeat.clear();
      notify();
    },
    snapshot: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    publish: (next: RunNotifySnapshot) => {
      const marks: Record<string, RunNotifyMark> = Object.fromEntries(
        Object.entries(next.marks).filter(([, mark]) => mark !== undefined),
      );
      const same =
        state.titlePrefix === next.titlePrefix &&
        Object.keys(marks).length === Object.keys(state.marks).length &&
        Object.entries(marks).every(([key, mark]) => state.marks[key] === mark);
      if (same) {
        return;
      }
      state = { marks, titlePrefix: next.titlePrefix };
      for (const listener of listeners) {
        listener();
      }
    },
  };
}

/** Creates a controller wired to the given store. Exactly one host for the page. */
export function startRunNotifyHost(
  store: RunNotifyStore,
  options: RunNotifyHostOptions = {},
): RunNotifyHost {
  const now = options.now ?? (() => Date.now());
  const deliver =
    options.deliver ?? ((notification) => void defaultDeliver(notification, options.openSession));
  const nudge = options.nudge ?? defaultNudge;
  const controller = createRunNotifyController({
    now: options.now,
    isVisible: options.isVisible,
    getCurrentSession: options.getCurrentSession,
    getSessionName: options.getSessionName,
    prefs: options.prefs,
    notifyPrefs: options.notifyPrefs,
    onChange: (snapshot) => store.publish(snapshot),
    // Run-id de-duplication is handled by the single page controller.
    // Identical message text is not an effect identity.
    onNotify: deliver,
    onAttention: (attention) => nudge(attention.outcome),
  });
  return {
    controller,
    store,
    handleGatewayEvent: (eventName, payload) => {
      controller.handleGatewayEvent(eventName, payload);
      // Injection: every non-lifecycle agent / tool event of a running session
      // pulses its mark (`beat(key)`); the store throttles and ignores others.
      if (!payload || (eventName !== "agent" && eventName !== "session.tool")) {
        return;
      }
      if (payload.stream === "lifecycle" || typeof payload.sessionKey !== "string") {
        return;
      }
      store.beat(payload.sessionKey, now());
    },
    dispose: () => controller.dispose(),
  };
}

type PageGateway = Pick<ApplicationGateway, "connection" | "subscribe" | "subscribeEvents">;
type PageTarget = RunNotifyGlobalTarget &
  Pick<EventTarget, "addEventListener" | "removeEventListener">;
type PageDocument = Pick<Document, "hidden" | "addEventListener" | "removeEventListener">;
type PagePane = {
  currentSession: () => string;
  active: () => boolean;
  checkAsk: () => void;
};
type PageHostOptions = Pick<
  RunNotifyHostOptions,
  "getSessionName" | "openSession" | "now" | "deliver" | "nudge"
> & {
  gateway: PageGateway;
};
type PageBinding = {
  getRunStartedAt: (key: string) => number;
  notifyPrefs: () => NotifyPrefs;
  viewed: () => void;
  detach: () => void;
};

/** Preserve notification intake across pane unmounts; a visible Settings page is not a chat view. */
export function createRunNotifyPageLifetime(
  store: RunNotifyStore,
  target: PageTarget,
  doc: PageDocument,
) {
  type Owner = {
    gateway: PageGateway;
    attach: (pane: PagePane) => PageBinding;
    dispose: () => void;
  };
  let owner: Owner | null = null;
  const ensureOwner = (options: PageHostOptions): Owner | null => {
    if (runNotifyOwner(target) !== "native") {
      return null;
    }
    if (owner?.gateway !== options.gateway) {
      owner?.dispose();
      const gateway = options.gateway;
      const panes = new Set<PagePane>();
      let connection = gateway.connection;
      let disposed = false;
      let generation = 0;
      let notifyPrefs = takeNotifyPrefs(target[RUN_NOTIFY_GLOBAL]);
      const currentSession = () => [...panes].find((item) => item.active())?.currentSession() ?? "";
      const check = () => panes.forEach((item) => item.checkAsk());
      const readPrefs = () => {
        try {
          return readRunNotifyPrefs(target.localStorage?.getItem(RUN_NOTIFY_PREFS_KEY) ?? null);
        } catch {
          return readRunNotifyPrefs(null);
        }
      };
      let prefs = readPrefs();
      const createHost = () => {
        const hostGeneration = ++generation;
        return startRunNotifyHost(store, {
          ...options,
          openSession: (key) => {
            if (!disposed && generation === hostGeneration) {
              options.openSession?.(key);
            }
          },
          isVisible: () => !doc.hidden,
          getCurrentSession: currentSession,
          prefs,
          notifyPrefs,
        });
      };
      let host = createHost();
      const stopSnapshot = gateway.subscribe(() => {
        if (disposed) {
          return;
        }
        const next = gateway.connection;
        if (
          next.gatewayUrl !== connection.gatewayUrl ||
          next.token !== connection.token ||
          next.password !== connection.password
        ) {
          connection = next;
          host.dispose();
          store.reset();
          host = createHost();
          check();
        }
      });
      const stopEvents = gateway.subscribeEvents((event) => {
        if (!disposed) {
          host.handleGatewayEvent(
            event.event,
            event.payload as Parameters<RunNotifyHost["handleGatewayEvent"]>[1],
          );
          check();
        }
      });
      const recover = (event: Event) => {
        host.controller.handleRunRecovered((event as CustomEvent).detail ?? null);
        check();
      };
      const handleVisibility = () => {
        if (!doc.hidden && currentSession()) {
          host.controller.viewed(currentSession());
        }
        check();
      };
      const handlePrefs = (event: Event) => {
        notifyPrefs = takeNotifyPrefs((event as CustomEvent).detail, notifyPrefs);
        host.controller.setNotifyPrefs((event as CustomEvent).detail);
        check();
      };
      const setPrefs = (next: Partial<RunNotifyPrefs>) => {
        prefs = { ...prefs, ...next };
        host.controller.setPrefs(next);
      };
      const handleStorage = (event: Event) => {
        if ((event as StorageEvent).key === RUN_NOTIFY_PREFS_KEY) {
          setPrefs(readPrefs());
        }
      };
      const unregister = registerRunNotifyPane(
        { viewed: (key) => host.controller.viewed(key), setPrefs, currentSession },
        target,
      );
      target.addEventListener("pinkie:run-recovered", recover);
      target.addEventListener("pinkie:prefs-change", handlePrefs);
      target.addEventListener("storage", handleStorage);
      doc.addEventListener("visibilitychange", handleVisibility);
      owner = {
        gateway,
        attach: (item) => {
          panes.add(item);
          const viewed = () => {
            if (
              !disposed &&
              panes.has(item) &&
              !doc.hidden &&
              item.active() &&
              item.currentSession()
            ) {
              host.controller.viewed(item.currentSession());
            }
          };
          viewed();
          return {
            getRunStartedAt: (key) => (disposed ? 0 : host.controller.getRunStartedAt(key)),
            notifyPrefs: () => ({ ...notifyPrefs }),
            viewed,
            detach: () => {
              panes.delete(item);
            },
          };
        },
        dispose: () => {
          disposed = true;
          stopEvents();
          stopSnapshot();
          unregister();
          target.removeEventListener("pinkie:run-recovered", recover);
          target.removeEventListener("pinkie:prefs-change", handlePrefs);
          target.removeEventListener("storage", handleStorage);
          doc.removeEventListener("visibilitychange", handleVisibility);
          panes.clear();
          host.dispose();
          store.reset();
        },
      };
    }
    return owner;
  };
  return {
    // The application, not a chat view, owns the gateway subscription and replay listener.
    // Wait for deferred legacy scripts to claim their owner before creating any native host.
    start: (options: PageHostOptions) => {
      let started: Owner | null = null;
      const cancel = onRunNotifyOwnerDecided((decision) => {
        if (decision === "native") {
          started = ensureOwner(options);
        }
      }, target);
      return () => {
        cancel();
        if (started && started === owner) {
          started.dispose();
          owner = null;
        }
      };
    },
    attach: (options: PageHostOptions, pane: PagePane) =>
      ensureOwner(options)?.attach(pane) ?? null,
    dispose: () => {
      owner?.dispose();
      owner = null;
    },
  };
}

let pageLifetime: ReturnType<typeof createRunNotifyPageLifetime> | null = null;
let pageStore: RunNotifyStore | null = null;
function getPageLifetime(store: RunNotifyStore) {
  if (!pageLifetime || pageStore !== store) {
    pageLifetime?.dispose();
    pageStore = store;
    pageLifetime = createRunNotifyPageLifetime(store, window as unknown as PageTarget, document);
  }
  return pageLifetime;
}

export function runNotifyPageOptions(
  context: Pick<ApplicationContext, "gateway" | "sessions">,
): PageHostOptions {
  return {
    gateway: context.gateway,
    getSessionName: (key) => {
      const row = context.sessions.state.result?.sessions?.find((session) => session.key === key);
      return resolveSessionDisplayName(key, row);
    },
    openSession: (key) => {
      const bridge = (
        globalThis as unknown as Record<
          string,
          { openSession?: (key: string) => unknown } | undefined
        >
      )["__pinkieNativeBridge"];
      if (typeof bridge?.openSession === "function") {
        bridge.openSession(key);
      } else {
        context.gateway.setSessionKey(key);
      }
    },
  };
}

export function startRunNotifyPage(store: RunNotifyStore, options: PageHostOptions) {
  return getPageLifetime(store).start(options);
}

export function attachRunNotifyPage(
  store: RunNotifyStore,
  options: PageHostOptions,
  pane: PagePane,
) {
  return getPageLifetime(store).attach(options, pane);
}

export function applyRunNotifyTitle(title: string, prefix: string): string {
  const base = title.replace(/^[✓!?] /, "");
  return prefix ? prefix + base : base;
}
