/**
 * DOM watch helpers (migrated from `dom-watch.js`).
 *
 * Wraps native observer creation/batching and `setInterval`-based polling
 * behind an optional, per-call `env` so callers can test timer- and
 * mutation-driven code without depending on ambient browser globals. Mirrors
 * the legacy global namespace: `createObserver`, `observe`,
 * `watchTree`, `watch`, `every`, `poll`, `placeInRail`, `stats`.
 */

export interface DomWatchEnv {
  doc?: Document;
  MutationObserverCtor?: typeof MutationObserver;
  setInterval?: (handler: () => void, ms: number) => ReturnType<typeof setInterval>;
  clearInterval?: (id: ReturnType<typeof setInterval>) => void;
  requestAnimationFrame?: (cb: () => void) => number;
  isHidden?: () => boolean;
}

export interface WatchableObserver extends MutationObserver {
  watch: (target: Node, options?: MutationObserverInit) => void;
}

export interface WatchTreeHandle {
  disconnect: () => void;
  reconnect: (nextTarget: Node, nextOptions?: MutationObserverInit) => void;
  takeRecords: () => MutationRecord[];
}

export interface WatchHandle {
  disconnect: () => void;
}

export interface TimerHandle {
  stop: () => void;
}

export interface DomWatchStats {
  createdObservers: number;
  timerCount: number;
}

let createdObservers = 0;
const timers = new Set<TimerHandle>();

function resolveDoc(env?: DomWatchEnv): Document {
  return env?.doc ?? document;
}

function resolveObserverCtor(env?: DomWatchEnv): typeof MutationObserver {
  return env?.MutationObserverCtor ?? MutationObserver;
}

function resolveIsHidden(env?: DomWatchEnv): () => boolean {
  if (env?.isHidden) {
    return env.isHidden;
  }
  const doc = resolveDoc(env);
  return () => doc.hidden;
}

export function createObserver(callback: MutationCallback, env?: DomWatchEnv): WatchableObserver {
  const Ctor = resolveObserverCtor(env);
  const observer = new Ctor(callback) as WatchableObserver;
  createdObservers += 1;
  observer.watch = function watchWithSubtree(
    this: WatchableObserver,
    target: Node,
    options?: MutationObserverInit,
  ): void {
    if (options !== undefined && options !== null && typeof options !== "object") {
      this.observe(target, options as unknown as MutationObserverInit);
      return;
    }
    this.observe(target, { ...options, subtree: true });
  };
  return observer;
}

export function observe(
  target: Node,
  callback: MutationCallback,
  options?: MutationObserverInit,
  env?: DomWatchEnv,
): WatchableObserver {
  const observer = createObserver(callback, env);
  observer.observe(target, options);
  return observer;
}

export function watchTree(
  target: Node | null | undefined,
  callback: MutationCallback,
  options: MutationObserverInit = {},
  env?: DomWatchEnv,
): WatchTreeHandle {
  const observer = createObserver(callback, env);
  if (target) {
    observer.watch(target, options);
  }
  return {
    disconnect: () => observer.disconnect(),
    reconnect: (nextTarget, nextOptions) => observer.watch(nextTarget, nextOptions || options),
    takeRecords: () => observer.takeRecords(),
  };
}

export interface WatchOptions {
  always?: boolean;
  immediate?: boolean;
}

export function watch(
  selector: string | null | undefined,
  handler: (nodes: Element[], batch: MutationRecord[]) => void,
  options: WatchOptions = {},
  env?: DomWatchEnv,
): WatchHandle {
  const doc = resolveDoc(env);
  const raf =
    env?.requestAnimationFrame ??
    (typeof requestAnimationFrame === "function" ? requestAnimationFrame : undefined);
  const isHidden = resolveIsHidden(env);

  let pendingRecords: MutationRecord[] = [];
  let rafScheduled = false;
  let active = true;

  function flush(): void {
    rafScheduled = false;
    if (!active) {
      return;
    }
    const batch = pendingRecords;
    pendingRecords = [];
    const nodes = typeof selector === "string" && selector ? doc.querySelectorAll(selector) : null;
    if (!nodes || nodes.length > 0 || options.always) {
      handler(nodes ? Array.from(nodes) : [], batch);
    }
  }

  function schedule(): void {
    if (rafScheduled || !active) {
      return;
    }
    rafScheduled = true;
    if (typeof raf === "function" && !isHidden()) {
      raf(flush);
    } else {
      Promise.resolve().then(flush);
    }
  }

  const observer = createObserver((records) => {
    for (const record of records) {
      pendingRecords.push(record);
    }
    schedule();
  }, env);

  function start(): void {
    if (!active || !doc.documentElement) {
      return;
    }
    observer.watch(doc.documentElement, {
      childList: true,
      attributes: true,
      characterData: true,
    });
  }

  if (doc.documentElement) {
    start();
  } else {
    doc.addEventListener("DOMContentLoaded", start, { once: true });
  }

  if (options.immediate) {
    schedule();
  }

  return {
    disconnect() {
      active = false;
      pendingRecords = [];
      observer.disconnect();
    },
  };
}

export interface EveryOptions {
  pauseWhenHidden?: boolean;
}

export function every(
  ms: number,
  handler: () => void,
  options: EveryOptions = {},
  env?: DomWatchEnv,
): TimerHandle {
  const pauseWhenHidden = Boolean(options && options.pauseWhenHidden === true);
  const isHidden = resolveIsHidden(env);
  const fn = pauseWhenHidden
    ? () => {
        if (!isHidden()) {
          handler();
        }
      }
    : handler;
  const setIntervalFn = env?.setInterval ?? setInterval;
  const clearIntervalFn = env?.clearInterval ?? clearInterval;
  let active = true;
  const id = setIntervalFn(fn, ms) as ReturnType<typeof setInterval>;
  const entry: TimerHandle = {
    stop() {
      if (!active) {
        return;
      }
      active = false;
      clearIntervalFn(id);
      timers.delete(entry);
    },
  };
  timers.add(entry);
  return entry;
}

export function poll(
  handler: () => void,
  ms: number,
  options: EveryOptions = {},
  env?: DomWatchEnv,
): TimerHandle {
  return every(ms, handler, options, env);
}

// Keep the right-rail entries in the same fixed order as the legacy head
// script, independent of which feature mounts first. Match its treatment of
// unknown IDs (index -1) and return the element from native insertBefore().
const RAIL_ENTRY_ORDER = [
  "pinkie-night-rail-entry",
  "pinkie-laser-rail-entry",
  "laolao-browser-workspace-entry",
  "pinkie-whiteboard-entry",
  "pinkie-party-entry",
  "pinkie-roundtable-entry",
  "pinkie-power-entry",
];

export function placeInRail<T extends Element>(rail: Element, element: T): T {
  const index = RAIL_ENTRY_ORDER.indexOf(element.id);
  const next = Array.from(rail.children).find(
    (child) => RAIL_ENTRY_ORDER.indexOf(child.id) > index,
  );
  return rail.insertBefore(element, next ?? null);
}

export function stats(): DomWatchStats {
  return {
    createdObservers,
    timerCount: timers.size,
  };
}
