/**
 * K6-15b run-notify permission ask: the one-time "碧琪做完事，要不要敲敲你？"
 * prompt from super-pinkie `ui/injections/laolao-run-notify.js`
 * (`permissionPrompt` / `answerPermission` / the long-run check in its poll).
 *
 * Pure rules plus a small timer-driven scheduler; the chat pane renders the
 * prompt from `onChange`. No DOM, no observers, no `window.__*` globals.
 *
 * Native shells report their permission state through a page global
 * (`window.__pinkieNotifyPermission`) that K6 code may not define, so with a
 * native notifier present the prompt is not shown -- the same as the
 * injection before the shell has reported a state.
 */

import { RUN_NOTIFY_LONG_RUN_MS, type NotifyPrefs } from "./run-notify-helpers.ts";

/** localStorage key of the list/title switches (设置 → 外观与声音). */
export const RUN_NOTIFY_PREFS_KEY = "pinkie.runNotify.v1";
/** localStorage key recording that the permission question was answered. */
export const RUN_NOTIFY_ASKED_KEY = "pinkie.runNotify.permissionAsked.v1";

export const RUN_NOTIFY_ASK = Object.freeze({
  text: "碧琪做完事，要不要敲敲你？",
  yes: "好呀",
  no: "不用了",
});

export type RunNotifyStorage = {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
};

export type RunNotifyPermissionApi = {
  permission?: string;
  requestPermission?: () => unknown;
};

export type RunNotifyAskEnv = {
  notifyPrefs: Partial<NotifyPrefs>;
  hasNativeNotifier: boolean;
  notification: RunNotifyPermissionApi | null | undefined;
  storage: RunNotifyStorage | null | undefined;
};

function alreadyAsked(storage: RunNotifyStorage | null | undefined): boolean {
  try {
    return Boolean(storage?.getItem(RUN_NOTIFY_ASKED_KEY));
  } catch {
    return false;
  }
}

/** Exact injection `permissionPrompt()` rule for the web path. */
export function shouldAskRunNotifyPermission(env: RunNotifyAskEnv): boolean {
  if (env.notifyPrefs.done === false && env.notifyPrefs.waiting === false) {
    return false;
  }
  if (env.hasNativeNotifier) {
    return false;
  }
  if (!env.notification || env.notification.permission !== "default") {
    return false;
  }
  return !alreadyAsked(env.storage);
}

/** Exact injection `answerPermission()`: remember the answer, ask the browser on yes. */
export function answerRunNotifyPermission(
  yes: boolean,
  env: Pick<RunNotifyAskEnv, "notification" | "storage">,
): void {
  try {
    env.storage?.setItem(RUN_NOTIFY_ASKED_KEY, yes ? "yes" : "no");
  } catch {
    // Private mode / quota: the question may come back next time, as before.
  }
  if (!yes) {
    return;
  }
  try {
    void env.notification?.requestPermission?.();
  } catch {
    // Old browsers without the promise API: nothing else to do.
  }
}

export type RunNotifyAskTimerHandle = unknown;

export type RunNotifyAskOptions = {
  now?: () => number;
  setTimeout?: (fn: () => void, ms: number) => RunNotifyAskTimerHandle;
  clearTimeout?: (handle: RunNotifyAskTimerHandle) => void;
  isVisible: () => boolean;
  getCurrentSession: () => string;
  /** Start time of the session's current run, or 0 when it is not running. */
  getRunStartedAt: (sessionKey: string) => number;
  canAsk: () => boolean;
  onChange: (open: boolean) => void;
};

export type RunNotifyAsk = {
  /** Re-evaluate after a gateway event, a session switch or a visibility change. */
  check: () => void;
  close: () => void;
  isOpen: () => boolean;
  dispose: () => void;
};

/**
 * Shows the ask once the run in the session being looked at has gone on for
 * 60 seconds while the page is visible; hides it again when that run ends
 * while the user is looking (the injection's `hidePrompt()` in `settle`).
 */
export function createRunNotifyAsk(options: RunNotifyAskOptions): RunNotifyAsk {
  const now = options.now ?? (() => Date.now());
  const setTimeoutFn =
    options.setTimeout ?? ((fn: () => void, ms: number) => globalThis.setTimeout(fn, ms));
  const clearTimeoutFn =
    options.clearTimeout ??
    ((handle: RunNotifyAskTimerHandle) =>
      globalThis.clearTimeout(handle as ReturnType<typeof globalThis.setTimeout>));
  let open = false;
  let disposed = false;
  let timer: RunNotifyAskTimerHandle | undefined;

  const clearTimer = () => {
    if (timer !== undefined) {
      clearTimeoutFn(timer);
      timer = undefined;
    }
  };
  const setOpen = (next: boolean) => {
    if (open === next) {
      return;
    }
    open = next;
    options.onChange(next);
  };

  function check(): void {
    if (disposed) {
      return;
    }
    clearTimer();
    const key = options.getCurrentSession();
    const startedAt = key ? options.getRunStartedAt(key) : 0;
    if (open) {
      if (!startedAt && options.isVisible()) {
        setOpen(false);
      }
      return;
    }
    if (!startedAt) {
      return;
    }
    const elapsed = now() - startedAt;
    if (elapsed < RUN_NOTIFY_LONG_RUN_MS) {
      timer = setTimeoutFn(check, RUN_NOTIFY_LONG_RUN_MS - elapsed);
      return;
    }
    if (options.isVisible() && options.canAsk()) {
      setOpen(true);
    }
  }

  return {
    check,
    close: () => setOpen(false),
    isOpen: () => open,
    dispose: () => {
      disposed = true;
      clearTimer();
    },
  };
}
