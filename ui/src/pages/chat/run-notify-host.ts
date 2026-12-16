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

import {
  createRunNotifyController,
  type RunNotifyControllerApi,
  type RunNotifyMark,
  type RunNotifySnapshot,
} from "./run-notify-controller.ts";
import type { RunNotifyOutcome, RunNotifyPrefs } from "./run-notify-helpers.ts";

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
  /** Returns true the first time a one-shot effect token is claimed. */
  claimEffect: (token: string) => boolean;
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
  const deliveredTokens = new Set<string>();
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
      setTimeoutFn(() => {
        if (!beating.has(sessionKey)) {
          return;
        }
        const next = new Set(beating);
        next.delete(sessionKey);
        beating = next.size ? next : EMPTY_BEATS;
        notify();
      }, RUN_NOTIFY_BEAT_FOR_MS);
      return true;
    },
    claimEffect: (token: string) => {
      if (deliveredTokens.has(token)) {
        return false;
      }
      deliveredTokens.add(token);
      if (deliveredTokens.size > 200) {
        const oldest: string | undefined = deliveredTokens.values().next().value;
        if (oldest !== undefined) {
          deliveredTokens.delete(oldest);
        }
      }
      return true;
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
    onNotify: (notification) => {
      // With split panes both controllers see the same event. De-duplicate at
      // the store level so exactly one system notification is delivered.
      const token = `notify:${notification.sessionKey}|${notification.title}|${notification.body}`;
      if (store.claimEffect(token)) {
        deliver(notification);
      }
    },
    onAttention: (attention) => {
      const token = `attention:${attention.sessionKey}|${attention.outcome}`;
      if (store.claimEffect(token)) {
        nudge(attention.outcome);
      }
    },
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

export function applyRunNotifyTitle(title: string, prefix: string): string {
  const base = title.replace(/^[✓!?] /, "");
  return prefix ? prefix + base : base;
}
