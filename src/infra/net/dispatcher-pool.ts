/** Keeps connections to model services open between requests, so a reply does not start with a new TCP + TLS handshake. */
import type { Dispatcher } from "undici";
import { closeDispatcher } from "./ssrf.js";

/** Undici options for a pooled dispatcher. A server's `Keep-Alive: timeout=` hint replaces keepAliveTimeout. */
export const POOLED_KEEP_ALIVE = { keepAliveTimeout: 50_000, keepAliveMaxTimeout: 600_000 };
/** First TCP probe while idle: routers that silently drop a quiet connection are noticed before the next request. */
export const POOLED_TCP_PROBE_MS = 15_000;
const IDLE_CLOSE_MS = 600_000;
const MAX_IDLE = 16;

type Entry = { dispatcher: Dispatcher; users: number; timer?: ReturnType<typeof setTimeout> };
const entries = new Map<string, Entry>();

function drop(key: string, entry: Entry): void {
  clearTimeout(entry.timer);
  if (entries.get(key) === entry) {
    entries.delete(key);
  }
  if (entry.users === 0) {
    void closeDispatcher(entry.dispatcher);
  }
}

export type PooledDispatcher = {
  dispatcher: Dispatcher;
  /** `reusable: false` after a failed request: running requests finish, new ones get a fresh connection. */
  release: (reusable: boolean) => void;
};

/** `key` must cover everything that decides where and how the dispatcher connects. */
export function acquirePooledDispatcher(key: string, create: () => Dispatcher): PooledDispatcher {
  const entry = entries.get(key) ?? { dispatcher: create(), users: 0 };
  entries.set(key, entry);
  clearTimeout(entry.timer);
  entry.users += 1;
  let released = false;
  return {
    dispatcher: entry.dispatcher,
    release: (reusable) => {
      if (released) {
        return;
      }
      released = true;
      entry.users -= 1;
      if (!reusable || entries.get(key) !== entry) {
        drop(key, entry);
        return;
      }
      if (entry.users > 0) {
        return;
      }
      entry.timer = setTimeout(() => drop(key, entry), IDLE_CLOSE_MS);
      entry.timer.unref?.();
      // Most recently used last, so the map's first idle entry is the oldest one.
      entries.delete(key);
      entries.set(key, entry);
      const idle = [...entries].filter(([, item]) => item.users === 0);
      for (const [oldKey, old] of idle.slice(0, Math.max(0, idle.length - MAX_IDLE))) {
        drop(oldKey, old);
      }
    },
  };
}

export function closePooledDispatchers(): void {
  for (const [key, entry] of entries) {
    drop(key, entry);
  }
}
