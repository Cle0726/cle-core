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
import type { RunNotifyPrefs } from "./run-notify-helpers.ts";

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
};

export type RunNotifyNotification = {
  sessionKey: string;
  title: string;
  body: string;
};

export type RunNotifyHost = {
  controller: RunNotifyControllerApi;
  store: RunNotifyStore;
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
  nudge?: () => void;
  onPrefsChange?: (prefs: RunNotifyPrefs) => void;
};

const EMPTY_STATE: RunNotifyHostState = { marks: {}, titlePrefix: "" };

function defaultDeliver(notification: RunNotifyNotification): boolean {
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
    // Keep the system notification visible until the user dismisses it.
    // Clicking it focuses the window; session navigation is handled by the
    // native bridges (or by the user selecting the session in the sidebar).
    note.addEventListener?.("click", () => {
      try {
        (globalScope.focus as (() => void) | undefined)?.();
      } catch {
        // Ignore focus failures.
      }
    });
    return true;
  } catch {
    return false;
  }
}

function defaultNudge(): void {
  const globalScope = globalThis as unknown as Record<string, unknown>;
  const webkit = globalScope.webkit as
    | { messageHandlers?: Record<string, { postMessage?: (value: unknown) => void }> }
    | undefined;
  const postNudge = webkit?.messageHandlers?.laolaoWindowControl?.postMessage;
  try {
    postNudge?.({
      action: "attention",
      kind: "done",
    });
  } catch {
    // No shell bridge: silently skip the nudge.
  }
  const pywebview = globalScope.pywebview as
    | { api?: { request_attention?: (kind: string) => void } }
    | undefined;
  try {
    pywebview?.api?.request_attention?.("done");
  } catch {
    // No shell bridge: silently skip the nudge.
  }
}

/** Creates one shared host store. Calls from multiple panes converge on it. */
export function createRunNotifyStore(): RunNotifyStore {
  let state: RunNotifyHostState = EMPTY_STATE;
  const listeners = new Set<RunNotifyHostSubscription>();
  const deliveredTokens = new Set<string>();
  return {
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
  const deliver = options.deliver ?? ((notification) => void defaultDeliver(notification));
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
        nudge();
      }
    },
  });
  return {
    controller,
    store,
    dispose: () => controller.dispose(),
  };
}

export function applyRunNotifyTitle(title: string, prefix: string): string {
  const base = title.replace(/^[✓!?] /, "");
  return prefix ? prefix + base : base;
}
