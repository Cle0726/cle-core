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
  attributes?: boolean;
  characterData?: boolean;
}

interface WatchEntry {
  selector: string | null | undefined;
  handler: (nodes: Element[], batch: MutationRecord[]) => void;
  always: boolean;
  attributes: boolean;
  characterData: boolean;
  pending: MutationRecord[];
  dirty: boolean;
  active: boolean;
}

interface WatchHub {
  doc: Document;
  raf: ((cb: () => void) => number) | undefined;
  isHidden: () => boolean;
  entries: Set<WatchEntry>;
  observer: WatchableObserver | null;
  watchingAttrs: boolean;
  watchingChar: boolean;
  rafScheduled: boolean;
  domReadyBound: boolean;
}

const watchHubs = new WeakMap<Document, Map<typeof MutationObserver, WatchHub>>();

function resolveRaf(env?: DomWatchEnv): ((cb: () => void) => number) | undefined {
  if (env && "requestAnimationFrame" in env) {
    return env.requestAnimationFrame;
  }
  return typeof requestAnimationFrame === "function"
    ? (cb) => requestAnimationFrame(cb)
    : undefined;
}

function getWatchHub(doc: Document, env?: DomWatchEnv): WatchHub {
  const Ctor = resolveObserverCtor(env);
  let byCtor = watchHubs.get(doc);
  if (!byCtor) {
    byCtor = new Map();
    watchHubs.set(doc, byCtor);
  }
  let hub = byCtor.get(Ctor);
  if (!hub) {
    hub = {
      doc,
      raf: resolveRaf(env),
      isHidden: resolveIsHidden(env),
      entries: new Set(),
      observer: null,
      watchingAttrs: false,
      watchingChar: false,
      rafScheduled: false,
      domReadyBound: false,
    };
    byCtor.set(Ctor, hub);
  } else if (env) {
    hub.raf = resolveRaf(env);
    hub.isHidden = resolveIsHidden(env);
  }
  return hub;
}

function deliverWatchRecords(hub: WatchHub, records: MutationRecord[]): void {
  if (hub.entries.size === 0 || records.length === 0) {
    return;
  }
  let anyDirty = false;
  for (const entry of hub.entries) {
    if (!entry.active) {
      continue;
    }
    for (const record of records) {
      if (
        !record.type ||
        record.type === "childList" ||
        (record.type === "attributes" && entry.attributes) ||
        (record.type === "characterData" && entry.characterData)
      ) {
        entry.pending.push(record);
        entry.dirty = true;
        anyDirty = true;
      }
    }
  }
  if (anyDirty) {
    scheduleWatchHub(hub);
  }
}

function flushWatchHub(hub: WatchHub): void {
  hub.rafScheduled = false;
  if (hub.entries.size === 0) {
    return;
  }
  const snapshot = Array.from(hub.entries);
  const queryCache = new Map<string, Element[]>();
  for (const entry of snapshot) {
    if (!entry.active || !entry.dirty) {
      continue;
    }
    const batch = entry.pending;
    entry.pending = [];
    entry.dirty = false;
    let nodes: Element[] | null = null;
    if (typeof entry.selector === "string" && entry.selector) {
      let cached = queryCache.get(entry.selector);
      if (!cached) {
        cached = Array.from(hub.doc.querySelectorAll(entry.selector));
        queryCache.set(entry.selector, cached);
      }
      nodes = cached;
    }
    if (!nodes || nodes.length > 0 || entry.always) {
      try {
        entry.handler(nodes ? nodes.slice() : [], batch);
      } catch (err) {
        if (typeof reportError === "function") {
          reportError(err);
        } else {
          queueMicrotask(() => {
            throw err;
          });
        }
      }
    }
  }
}

function scheduleWatchHub(hub: WatchHub): void {
  if (hub.rafScheduled || hub.entries.size === 0) {
    return;
  }
  hub.rafScheduled = true;
  const raf = hub.raf;
  const isHidden = hub.isHidden;
  if (typeof raf === "function" && !isHidden()) {
    raf(() => flushWatchHub(hub));
  } else {
    Promise.resolve().then(() => flushWatchHub(hub));
  }
}

function syncWatchHubObserver(hub: WatchHub, env?: DomWatchEnv): void {
  if (hub.entries.size === 0) {
    if (hub.observer) {
      hub.observer.disconnect();
      hub.observer = null;
    }
    hub.watchingAttrs = false;
    hub.watchingChar = false;
    return;
  }
  let needAttrs = false;
  let needChar = false;
  for (const entry of hub.entries) {
    if (entry.attributes) {
      needAttrs = true;
    }
    if (entry.characterData) {
      needChar = true;
    }
  }
  const start = (): void => {
    if (hub.entries.size === 0 || !hub.doc.documentElement) {
      return;
    }
    if (!hub.observer) {
      hub.observer = createObserver((records) => {
        deliverWatchRecords(hub, records);
      }, env);
    } else if (hub.watchingAttrs === needAttrs && hub.watchingChar === needChar) {
      return;
    } else {
      const pending = hub.observer.takeRecords();
      hub.observer.disconnect();
      if (pending.length > 0) {
        deliverWatchRecords(hub, pending);
      }
    }
    hub.watchingAttrs = needAttrs;
    hub.watchingChar = needChar;
    hub.observer.watch(hub.doc.documentElement, {
      childList: true,
      attributes: needAttrs,
      characterData: needChar,
    });
  };
  if (hub.doc.documentElement) {
    start();
  } else if (!hub.domReadyBound) {
    hub.domReadyBound = true;
    hub.doc.addEventListener(
      "DOMContentLoaded",
      () => {
        hub.domReadyBound = false;
        syncWatchHubObserver(hub, env);
      },
      { once: true },
    );
  }
}

export function watch(
  selector: string | null | undefined,
  handler: (nodes: Element[], batch: MutationRecord[]) => void,
  options: WatchOptions = {},
  env?: DomWatchEnv,
): WatchHandle {
  const doc = resolveDoc(env);
  const hub = getWatchHub(doc, env);
  const entry: WatchEntry = {
    selector,
    handler,
    always: Boolean(options.always),
    attributes: options.attributes !== false,
    characterData: options.characterData !== false,
    pending: [],
    dirty: Boolean(options.immediate),
    active: true,
  };
  hub.entries.add(entry);
  syncWatchHubObserver(hub, env);

  if (options.immediate) {
    scheduleWatchHub(hub);
  }

  return {
    disconnect() {
      if (!entry.active) {
        return;
      }
      entry.active = false;
      entry.dirty = false;
      entry.pending = [];
      hub.entries.delete(entry);
      syncWatchHubObserver(hub, env);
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
