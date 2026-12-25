/**
 * K6-15 run-notify page globals (#486, coordinator 12-08 04:22).
 *
 * super-pinkie still has readers of the two names `laolao-run-notify.js` published:
 * - `window.__pinkieNotifyPermission(state)` -- the Mac shell reports the notification permission
 *   (`desktop/macos/pinkie/Sources/LauncherWebBridge.swift` `reportNotifyPermission`);
 * - `window.__pinkieRunNotify` -- `decide` / `prefs` / `notify` / `setPrefs` / `viewed` /
 *   `permissionPrompt` / `answerPermission`, read by laolao-metre-notify.js, laolao-metre-perm.js
 *   and laolao-settings-user.js.
 *
 * Ownership is decided at DOMContentLoaded, after every deferred injection has run (right away when
 * the document is already complete or the name is already taken), the same give-way as feedback-boot
 * and usage-cache. While laolao-run-notify.js still ships it claims both names first and keeps
 * owning marks and notifications. Then `runNotifyOwner()` is "legacy" and the chat panes start no
 * host (no double run). When the notification injection alone is retired, the native sidebar
 * projects its store onto retained legacy session rows without acquiring list ownership. Without
 * the legacy script native publishes both names. These are existing names,
 * not new globals.
 */

import {
  RUN_NOTIFY_ASK,
  RUN_NOTIFY_PREFS_KEY,
  answerRunNotifyPermission,
  shouldAskRunNotifyPermission,
  type RunNotifyPermissionApi,
  type RunNotifyStorage,
} from "./run-notify-ask.ts";
import {
  decideRunNotify,
  readRunNotifyPrefs,
  takeNotifyPrefs,
  type DecideRunNotifyOptions,
  type NotifyPrefs,
  type RunNotifyPrefs,
} from "./run-notify-helpers.ts";

export const RUN_NOTIFY_GLOBAL = "__pinkieRunNotify";
export const NOTIFY_PERMISSION_GLOBAL = "__pinkieNotifyPermission";
export const RUN_NOTIFY_NATIVE_MARK = Symbol.for("cle-core.run-notify.native");

type NativeNotify = { postMessage?: (message: unknown) => void };

export type RunNotifyGlobalTarget = Record<string, unknown> & {
  document?: Pick<Document, "readyState" | "addEventListener">;
  localStorage?: RunNotifyStorage;
  Notification?: unknown;
  webkit?: { messageHandlers?: Record<string, NativeNotify | undefined> };
  pywebview?: { api?: { notify?: unknown } };
  addEventListener?: (type: string, listener: (event: Event) => void) => void;
  dispatchEvent?: (event: Event) => boolean;
};

/** What a chat pane registers: its controller and the session it shows. */
export type RunNotifyPaneHandle = {
  viewed: (sessionKey: string) => void;
  setPrefs: (next: Partial<RunNotifyPrefs>) => void;
  currentSession: () => string;
};

export type RunNotifyOwner = "native" | "legacy" | "pending";

type State = {
  owner: RunNotifyOwner;
  nativePermission: string | null;
  notify: NotifyPrefs;
  panes: Set<RunNotifyPaneHandle>;
  listeners: Set<() => void>;
  decided: Set<(owner: RunNotifyOwner) => void>;
  installed: boolean;
};

const states = new WeakMap<object, State>();
const defaultTarget = () => globalThis as unknown as RunNotifyGlobalTarget;

function state(target: RunNotifyGlobalTarget): State {
  let current = states.get(target);
  if (!current) {
    current = {
      owner: "pending",
      nativePermission: null,
      notify: { done: true, waiting: true },
      panes: new Set(),
      listeners: new Set(),
      decided: new Set(),
      installed: false,
    };
    states.set(target, current);
  }
  return current;
}

function storageOf(target: RunNotifyGlobalTarget): RunNotifyStorage | null {
  try {
    return target.localStorage ?? null;
  } catch {
    return null;
  }
}

function notificationOf(target: RunNotifyGlobalTarget): RunNotifyPermissionApi | null {
  return typeof target.Notification === "function"
    ? (target.Notification as RunNotifyPermissionApi)
    : null;
}

function nativeNotifyOf(target: RunNotifyGlobalTarget): NativeNotify | null {
  const handler = target.webkit?.messageHandlers?.pinkieNotify;
  return typeof handler?.postMessage === "function" ? handler : null;
}

function hasNativeNotifier(target: RunNotifyGlobalTarget): boolean {
  return Boolean(nativeNotifyOf(target)) || typeof target.pywebview?.api?.notify === "function";
}

function readPrefs(target: RunNotifyGlobalTarget): RunNotifyPrefs {
  try {
    return readRunNotifyPrefs(storageOf(target)?.getItem(RUN_NOTIFY_PREFS_KEY) ?? null);
  } catch {
    return readRunNotifyPrefs(null);
  }
}

function changed(current: State): void {
  for (const listener of current.listeners) {
    listener();
  }
}

export function runNotifyOwner(target: RunNotifyGlobalTarget = defaultTarget()): RunNotifyOwner {
  return state(target).owner;
}

/** Calls `listener` once the owner is decided (right away if it already is). */
export function onRunNotifyOwnerDecided(
  listener: (owner: RunNotifyOwner) => void,
  target: RunNotifyGlobalTarget = defaultTarget(),
): () => void {
  const current = state(target);
  if (current.owner !== "pending") {
    listener(current.owner);
    return () => {};
  }
  current.decided.add(listener);
  return () => current.decided.delete(listener);
}

/** Permission the native shell last reported ("default" / "granted" / "denied"), or null. */
export function nativeNotifyPermission(
  target: RunNotifyGlobalTarget = defaultTarget(),
): string | null {
  return state(target).nativePermission;
}

/** Called when the shell reports a permission or the notify switches change. */
export function onRunNotifyGlobalChange(
  listener: () => void,
  target: RunNotifyGlobalTarget = defaultTarget(),
): () => void {
  const current = state(target);
  current.listeners.add(listener);
  return () => current.listeners.delete(listener);
}

export function registerRunNotifyPane(
  pane: RunNotifyPaneHandle,
  target: RunNotifyGlobalTarget = defaultTarget(),
): () => void {
  const current = state(target);
  current.panes.add(pane);
  return () => current.panes.delete(pane);
}

/** Injection `permissionPrompt()`, native shell included. */
export function runNotifyPermissionPrompt(
  target: RunNotifyGlobalTarget = defaultTarget(),
): { text: string; buttons: [string, string] } | null {
  const current = state(target);
  const ask = shouldAskRunNotifyPermission({
    notifyPrefs: current.notify,
    hasNativeNotifier: hasNativeNotifier(target),
    nativePermission: current.nativePermission,
    notification: notificationOf(target),
    storage: storageOf(target),
  });
  return ask
    ? { text: RUN_NOTIFY_ASK.text, buttons: [RUN_NOTIFY_ASK.yes, RUN_NOTIFY_ASK.no] }
    : null;
}

/** Injection `answerPermission()`: native shell first, else the browser. */
export function answerRunNotify(
  yes: boolean,
  target: RunNotifyGlobalTarget = defaultTarget(),
): void {
  answerRunNotifyPermission(yes, {
    native: nativeNotifyOf(target),
    notification: notificationOf(target),
    storage: storageOf(target),
  });
}

function createApi(target: RunNotifyGlobalTarget) {
  const current = state(target);
  return Object.freeze({
    decide: ({
      prefs = readPrefs(target),
      notify = current.notify,
      ...run
    }: DecideRunNotifyOptions) => decideRunNotify({ ...run, prefs, notify }),
    viewed: (sessionKey?: string) => {
      for (const pane of current.panes) {
        pane.viewed(typeof sessionKey === "string" ? sessionKey : pane.currentSession());
      }
    },
    permissionPrompt: () => runNotifyPermissionPrompt(target),
    answerPermission: (yes: boolean) => answerRunNotify(Boolean(yes), target),
    get prefs() {
      return { ...readPrefs(target) };
    },
    get notify() {
      return { ...current.notify };
    },
    setPrefs: (next: Partial<RunNotifyPrefs>) => {
      const prefs = { ...readPrefs(target), ...next };
      try {
        storageOf(target)?.setItem(RUN_NOTIFY_PREFS_KEY, JSON.stringify(prefs));
      } catch {
        // Private mode / quota: the panes still get the new switches below.
      }
      for (const pane of current.panes) {
        pane.setPrefs(prefs);
      }
      target.dispatchEvent?.(new CustomEvent("pinkie:run-notify-prefs", { detail: { ...prefs } }));
    },
    [RUN_NOTIFY_NATIVE_MARK]: true,
  });
}

/** Decide the owner now: legacy if laolao-run-notify.js already claimed the name, else native. */
export function decideRunNotifyOwner(
  target: RunNotifyGlobalTarget = defaultTarget(),
): RunNotifyOwner {
  const current = state(target);
  if (current.owner !== "pending") {
    return current.owner;
  }
  const existing = Object.hasOwn(target, RUN_NOTIFY_GLOBAL) ? target[RUN_NOTIFY_GLOBAL] : undefined;
  if (existing && !(existing as Record<symbol, unknown>)[RUN_NOTIFY_NATIVE_MARK]) {
    current.owner = "legacy";
  } else {
    current.owner = "native";
    if (!existing) {
      target[RUN_NOTIFY_GLOBAL] = createApi(target);
      target[NOTIFY_PERMISSION_GLOBAL] = (value: unknown) => {
        current.nativePermission = String(value || "");
        changed(current);
      };
    }
    target.addEventListener?.("pinkie:prefs-change", (event) => {
      current.notify = takeNotifyPrefs((event as CustomEvent<unknown>).detail, current.notify);
      changed(current);
    });
    // Ask the shell for its current permission; it answers through __pinkieNotifyPermission.
    try {
      nativeNotifyOf(target)?.postMessage?.({ action: "status" });
    } catch {
      // No shell bridge: the browser path reads Notification.permission directly.
    }
  }
  const listeners = [...current.decided];
  current.decided.clear();
  for (const listener of listeners) {
    listener(current.owner);
  }
  return current.owner;
}

/** Startup entry (pinkie-engines.ts). Idempotent per window. */
export function installRunNotifyGlobals(target: RunNotifyGlobalTarget = defaultTarget()): void {
  const current = state(target);
  const doc = target.document;
  if (current.installed || !doc) {
    return;
  }
  current.installed = true;
  // Already complete, or already claimed (legacy, or another evaluation of this module): the first
  // claim wins, decide now; waiting would hang a copy evaluated after DOMContentLoaded.
  if (doc.readyState === "complete" || Object.hasOwn(target, RUN_NOTIFY_GLOBAL)) {
    decideRunNotifyOwner(target);
    return;
  }
  doc.addEventListener("DOMContentLoaded", () => void decideRunNotifyOwner(target), { once: true });
}
