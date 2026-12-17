// K6 laolao-usage-cache give-way (#499 mac-review): the legacy injection
// `laolao-usage-cache.js` (defer) bails out when `window.Pinkie.usageCache` is already
// set (super-pinkie laolao-usage-cache.js:39); otherwise it claims that name, patches
// <openclaw-usage-page> and `replaceChildren`s its own cache panel while scheduling
// reloadUsage. Running next to the native panel that doubles both.
//
// The entry module runs before that deferred script, so the owner is decided at
// DOMContentLoaded, after every deferred injection has run (only an already `complete`
// document is decided right away, as feedback-boot does). If the legacy script claimed
// the name, native yields; if not, native claims the same name so a legacy script that
// arrives later stops at its own guard.
import { aggregateCacheMetrics, cacheMetrics } from "./cache-rate.ts";

export type UsageCacheOwner = "pending" | "native" | "legacy";

export type UsageCacheOwnerTarget = {
  document?: Pick<Document, "readyState" | "addEventListener">;
  Pinkie?: Record<string, unknown>;
};

type OwnerState = { owner: UsageCacheOwner; listeners: Set<() => void> };

const NATIVE_MARK = Symbol.for("cle-core.usage-cache.native");
const states = new WeakMap<object, OwnerState>();

const defaultTarget = () => globalThis as unknown as UsageCacheOwnerTarget;

function state(target: UsageCacheOwnerTarget): OwnerState {
  let current = states.get(target);
  if (!current) {
    current = { owner: "pending", listeners: new Set() };
    states.set(target, current);
  }
  return current;
}

export function usageCacheOwner(target: UsageCacheOwnerTarget = defaultTarget()): UsageCacheOwner {
  return state(target).owner;
}

/** Calls `listener` once the owner is decided (right away if it already is). */
export function onUsageCacheOwnerDecided(
  listener: () => void,
  target: UsageCacheOwnerTarget = defaultTarget(),
): () => void {
  const current = state(target);
  if (current.owner !== "pending") {
    listener();
    return () => {};
  }
  current.listeners.add(listener);
  return () => current.listeners.delete(listener);
}

export function decideUsageCacheOwner(
  target: UsageCacheOwnerTarget = defaultTarget(),
): UsageCacheOwner {
  const current = state(target);
  if (current.owner !== "pending") {
    return current.owner;
  }
  target.Pinkie ??= {};
  const ns = target.Pinkie;
  const claimed = Object.hasOwn(ns, "usageCache") ? ns.usageCache : undefined;
  if (claimed && !(claimed as Record<symbol, unknown>)[NATIVE_MARK]) {
    current.owner = "legacy";
  } else {
    if (!claimed) {
      ns.usageCache = Object.freeze({ cacheMetrics, aggregateCacheMetrics, [NATIVE_MARK]: true });
    }
    current.owner = "native";
  }
  const listeners = [...current.listeners];
  current.listeners.clear();
  for (const listener of listeners) {
    listener();
  }
  return current.owner;
}

/** Boot entry, called from the startup engine barrel (pinkie-engines.ts). */
export function installUsageCacheOwner(target: UsageCacheOwnerTarget = defaultTarget()): void {
  const doc = target.document;
  if (!doc) {
    return;
  }
  // Already claimed (by the legacy script or by another evaluation of this module that
  // decided at DOMContentLoaded): the first claim wins, so decide now. Waiting would hang
  // a copy evaluated after DOMContentLoaded while readyState is still `interactive`.
  const ns = target.Pinkie;
  if (doc.readyState === "complete" || (ns && Object.hasOwn(ns, "usageCache"))) {
    decideUsageCacheOwner(target);
    return;
  }
  doc.addEventListener("DOMContentLoaded", () => void decideUsageCacheOwner(target), {
    once: true,
  });
}
