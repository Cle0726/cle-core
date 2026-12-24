import {
  createWhiteboardController,
  type WhiteboardController,
  type WhiteboardHostMode,
  type WhiteboardPublicApi,
} from "./whiteboard-controller.ts";

export interface InstallWhiteboardOptions {
  win?: Window & Record<string, unknown>;
  doc?: Document;
  host?: WhiteboardHostMode;
  request?: (method: string, params?: unknown, timeoutMs?: number) => Promise<unknown>;
  now?: () => Date;
  entryPollMs?: number;
}

export type WhiteboardBootHandle = {
  readonly controller: WhiteboardController;
  readonly publicApi: Readonly<WhiteboardPublicApi>;
  dispose: () => void;
};

const DEFAULT_ENTRY_POLL_MS = 1500;
const QUIET_INTERVAL_KEY = "whiteboard-entry";

type StopHandle = () => void;

type QuietScheduler = {
  interval: (key: string, fn: () => void, ms: number) => unknown;
  unregister: (key: string) => unknown;
};

type DomWatch = {
  poll: (fn: () => void, ms: number, options?: { pauseWhenHidden: boolean }) => unknown;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return (typeof value === "object" || typeof value === "function") && value !== null;
}

function asQuietScheduler(value: unknown): QuietScheduler | null {
  return isRecord(value) &&
    typeof value.interval === "function" &&
    typeof value.unregister === "function"
    ? (value as QuietScheduler)
    : null;
}

function asDomWatch(value: unknown): DomWatch | null {
  return isRecord(value) && typeof value.poll === "function" ? (value as DomWatch) : null;
}

// Schedulers may hand back a bare stop function or a handle object; anything
// else (e.g. an id) is ignored and the `disposed` flag keeps the tick inert.
function toStopHandle(result: unknown): StopHandle | null {
  if (typeof result === "function") {
    const stop = result as () => unknown;
    return () => {
      stop();
    };
  }
  if (isRecord(result)) {
    for (const key of ["stop", "dispose", "cancel"] as const) {
      const method = result[key];
      if (typeof method === "function") {
        const bound = method as (this: unknown) => unknown;
        return () => {
          bound.call(result);
        };
      }
    }
  }
  return null;
}

function resolveWindow(
  options: InstallWhiteboardOptions,
): (Window & Record<string, unknown>) | undefined {
  if (options.win) {
    return options.win;
  }
  if (typeof window === "undefined") {
    return undefined;
  }
  return window as unknown as Window & Record<string, unknown>;
}

export function installWhiteboard(
  options: InstallWhiteboardOptions = {},
): WhiteboardBootHandle | null {
  const win = resolveWindow(options);
  if (!win) {
    return null;
  }
  const doc = options.doc ?? win.document;
  if (!doc) {
    return null;
  }

  // Coexistence guard: a legacy or prior native install already owns the slot.
  const existing = win.Pinkie;
  const existingPinkie = isRecord(existing) ? existing : null;
  if (existingPinkie?.whiteboard) {
    return null;
  }
  let ns: Record<string, unknown>;
  if (existingPinkie) {
    ns = existingPinkie;
  } else {
    ns = {};
    win.Pinkie = ns;
  }

  const controller = createWhiteboardController({
    win,
    doc,
    ...(options.host !== undefined ? { host: options.host } : {}),
    ...(options.request !== undefined ? { request: options.request } : {}),
    ...(options.now !== undefined ? { now: options.now } : {}),
  });

  const publicApi: Readonly<WhiteboardPublicApi> = Object.freeze({
    open: controller.open,
    close: controller.close,
    toggle: controller.toggle,
    isOpen: controller.isOpen,
    exportPng: controller.exportPng,
    allowed: controller.allowed,
  });
  ns.whiteboard = publicApi;

  let disposed = false;
  const tick = (): void => {
    if (disposed) {
      return;
    }
    controller.syncEntry();
  };

  const entryPollMs = options.entryPollMs ?? DEFAULT_ENTRY_POLL_MS;
  let stopPoll: StopHandle | null = null;
  const quiet = asQuietScheduler(win["__pinkieQuiet"]);
  const domWatch = quiet ? null : asDomWatch(ns.domWatch);
  const scheduledTick = () => {
    if (!doc.hidden) {
      tick();
    }
  };
  if (quiet) {
    quiet.interval(QUIET_INTERVAL_KEY, scheduledTick, entryPollMs);
    stopPoll = () => {
      quiet.unregister(QUIET_INTERVAL_KEY);
    };
  } else if (domWatch) {
    stopPoll = toStopHandle(domWatch.poll(scheduledTick, entryPollMs, { pauseWhenHidden: true }));
  }

  let onReady: (() => void) | null = null;
  if (doc.body) {
    tick();
  } else {
    const handler = (): void => {
      doc.removeEventListener("DOMContentLoaded", handler);
      onReady = null;
      tick();
    };
    onReady = handler;
    doc.addEventListener("DOMContentLoaded", handler, { once: true });
  }

  const dispose = (): void => {
    if (disposed) {
      return;
    }
    disposed = true;
    if (stopPoll) {
      stopPoll();
      stopPoll = null;
    }
    if (onReady) {
      doc.removeEventListener("DOMContentLoaded", onReady);
      onReady = null;
    }
    controller.dispose();
    if (ns.whiteboard === publicApi) {
      delete ns.whiteboard;
    }
  };

  return { controller, publicApi, dispose };
}
