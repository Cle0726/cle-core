/**
 * K6 native boot for the metre workspace.
 *
 * Replaces `super-pinkie`'s `ui/injections/laolao-metre-workspace.js`: wraps
 * `createMetreWorkspace`, starts at `DOMContentLoaded` (or immediately when
 * `document.readyState !== "loading"`), and publishes the instance as
 * `window.Pinkie.metreWorkspace`.
 *
 * Coexistence: stays inert when the legacy injection already owns
 * `window.Pinkie.metreWorkspace`. Polling reuses `Pinkie.domWatch.poll`, so
 * this boot adds zero observers/timers of its own and never writes any
 * `window.__*` global (`__pinkieSessionTools` is only read, if present).
 */

import {
  createMetreWorkspace,
  type MetreWorkspace,
  type SessionToolsLike,
} from "./metre-workspace.ts";

type TimerHandle = ReturnType<typeof setTimeout>;
type PollFn = (refresh: () => void, interval: number) => () => void;
type PinkieLike = Record<string, unknown> & { metreWorkspace?: MetreWorkspace };

export interface MetreWorkspaceTarget {
  readonly document: Document;
  setTimeout(handler: () => void, timeout?: number): TimerHandle;
  clearTimeout(handle: TimerHandle): void;
  addEventListener(
    type: string,
    listener: () => void,
    options?: boolean | AddEventListenerOptions,
  ): void;
  removeEventListener(
    type: string,
    listener: () => void,
    options?: boolean | EventListenerOptions,
  ): void;
  readonly localStorage?: Storage | null;
  readonly navigator?: Navigator;
  Pinkie?: unknown;
  [key: string]: unknown;
}

export interface MetreWorkspaceBoot {
  workspace: MetreWorkspace;
  dispose(): void;
}

const LEGACY_SESSION_TOOLS = "__pinkieSessionTools";

const noopPoll: PollFn = () => () => {};

function resolvePoll(domWatch: unknown): PollFn {
  if (domWatch === null || typeof domWatch !== "object") {
    return noopPoll;
  }
  const watch = domWatch as { poll?: unknown };
  if (typeof watch.poll !== "function") {
    return noopPoll;
  }
  const owner = watch as { poll: (refresh: () => void, interval: number) => unknown };
  return (fn, ms) => {
    const cancel = owner.poll(fn, ms);
    if (typeof cancel === "function") {
      return cancel as () => void;
    }
    // Both the native and injected domWatch publish a TimerHandle with stop().
    // Keep its receiver: dropping the handle leaks the shared 1500ms poll when
    // the workspace is detached and later mounted again.
    if (cancel && typeof cancel === "object") {
      const stop = (cancel as { stop?: unknown }).stop;
      if (typeof stop === "function") {
        return () => stop.call(cancel);
      }
    }
    return () => {};
  };
}

function resolveStorage(target: MetreWorkspaceTarget): Storage | null {
  try {
    return target.localStorage ?? null;
  } catch {
    return null;
  }
}

export function startMetreWorkspace(target: MetreWorkspaceTarget): MetreWorkspaceBoot | null {
  const existing = target.Pinkie;
  if (existing !== undefined && existing !== null && typeof existing !== "object") {
    return null;
  }
  let pinkie: PinkieLike;
  if (existing === undefined || existing === null) {
    pinkie = {};
    target.Pinkie = pinkie;
  } else {
    pinkie = existing as PinkieLike;
  }
  if (Object.hasOwn(pinkie, "metreWorkspace")) {
    return null;
  }

  const workspace = createMetreWorkspace({
    doc: target.document,
    win: target as unknown as Window,
    setTimeout: (handler, ms) => target.setTimeout(handler, ms),
    clearTimeout: (handle) => target.clearTimeout(handle),
    poll: resolvePoll(pinkie.domWatch),
    storage: resolveStorage(target),
    getKeymap: () => pinkie.keymap,
    getSessionTools: () =>
      ((target.PinkieSessionTools ?? target[LEGACY_SESSION_TOOLS]) as
        | SessionToolsLike
        | null
        | undefined) ?? null,
  });

  pinkie.metreWorkspace = workspace;
  workspace.attach();

  return {
    workspace,
    dispose() {
      workspace.destroy();
      if (pinkie.metreWorkspace === workspace) {
        delete pinkie.metreWorkspace;
      }
    },
  };
}

export function installMetreWorkspace(
  target: MetreWorkspaceTarget = globalThis as unknown as MetreWorkspaceTarget,
): () => void {
  let boot: MetreWorkspaceBoot | null = null;
  let disposed = false;

  const start = (): void => {
    target.removeEventListener("DOMContentLoaded", start);
    if (disposed || boot) {
      return;
    }
    boot = startMetreWorkspace(target);
  };

  if (target.document.readyState === "loading") {
    target.addEventListener("DOMContentLoaded", start);
  } else {
    start();
  }

  return () => {
    disposed = true;
    target.removeEventListener("DOMContentLoaded", start);
    boot?.dispose();
    boot = null;
  };
}
