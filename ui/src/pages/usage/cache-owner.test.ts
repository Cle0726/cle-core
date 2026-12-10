import { describe, expect, it, vi } from "vitest";
import {
  decideUsageCacheOwner,
  installUsageCacheOwner,
  onUsageCacheOwnerDecided,
  usageCacheOwner,
  type UsageCacheOwnerTarget,
} from "./cache-owner.ts";

type FakeTarget = UsageCacheOwnerTarget & { fireDomContentLoaded: () => void };

function fakeTarget(readyState: DocumentReadyState): FakeTarget {
  const handlers: Array<() => void> = [];
  const target: FakeTarget = {
    document: {
      readyState,
      addEventListener: ((type: string, handler: () => void) => {
        if (type === "DOMContentLoaded") {
          handlers.push(handler);
        }
      }) as Document["addEventListener"],
    },
    fireDomContentLoaded: () => {
      for (const handler of handlers.splice(0)) {
        handler();
      }
    },
  };
  return target;
}

// Same guard as super-pinkie ui/injections/laolao-usage-cache.js:37-39 / :127.
function runLegacyInjection(target: UsageCacheOwnerTarget): boolean {
  target.Pinkie = target.Pinkie || {};
  const ns = target.Pinkie;
  if (ns.usageCache) {
    return false;
  }
  ns.usageCache = Object.freeze({ render: () => {}, install: () => {} });
  return true;
}

describe("usage cache owner (#499 give-way to laolao-usage-cache.js)", () => {
  it("waits for DOMContentLoaded when the entry runs at interactive, then yields to a legacy owner", () => {
    const target = fakeTarget("interactive");
    installUsageCacheOwner(target);
    expect(usageCacheOwner(target)).toBe("pending");

    // The deferred legacy script runs after the entry module, before DOMContentLoaded.
    expect(runLegacyInjection(target)).toBe(true);
    const legacy = target.Pinkie?.usageCache;

    target.fireDomContentLoaded();
    expect(usageCacheOwner(target)).toBe("legacy");
    expect(target.Pinkie?.usageCache).toBe(legacy);
  });

  it("claims window.Pinkie.usageCache when no legacy script ran, so a late legacy script stops at its guard", () => {
    const target = fakeTarget("loading");
    installUsageCacheOwner(target);
    target.fireDomContentLoaded();

    expect(usageCacheOwner(target)).toBe("native");
    const claimed = target.Pinkie?.usageCache as Record<string, unknown>;
    expect(Object.isFrozen(claimed)).toBe(true);
    expect(typeof claimed.cacheMetrics).toBe("function");
    expect(typeof claimed.aggregateCacheMetrics).toBe("function");
    expect(runLegacyInjection(target)).toBe(false);
    expect(target.Pinkie?.usageCache).toBe(claimed);
  });

  it("decides right away only for a complete document", () => {
    const done = fakeTarget("complete");
    installUsageCacheOwner(done);
    expect(usageCacheOwner(done)).toBe("native");

    const legacyFirst = fakeTarget("complete");
    runLegacyInjection(legacyFirst);
    installUsageCacheOwner(legacyFirst);
    expect(usageCacheOwner(legacyFirst)).toBe("legacy");
  });

  it("keeps the first decision and keeps other Pinkie namespaces intact", () => {
    const enginesSync = { ready: true };
    const target: UsageCacheOwnerTarget = { Pinkie: { enginesSync } };
    expect(decideUsageCacheOwner(target)).toBe("native");
    runLegacyInjection(target);
    expect(decideUsageCacheOwner(target)).toBe("native");
    expect(target.Pinkie?.enginesSync).toBe(enginesSync);
  });

  it("notifies listeners once when decided, immediately after, and not after unsubscribe", () => {
    const target = fakeTarget("interactive");
    installUsageCacheOwner(target);
    const early = vi.fn();
    const dropped = vi.fn();
    onUsageCacheOwnerDecided(early, target);
    const off = onUsageCacheOwnerDecided(dropped, target);
    off();
    expect(early).not.toHaveBeenCalled();

    target.fireDomContentLoaded();
    decideUsageCacheOwner(target);
    expect(early).toHaveBeenCalledTimes(1);
    expect(dropped).not.toHaveBeenCalled();

    const late = vi.fn();
    onUsageCacheOwnerDecided(late, target);
    expect(late).toHaveBeenCalledTimes(1);
  });

  it("a second evaluation of the module after DOMContentLoaded follows the first claim instead of hanging", async () => {
    const target = fakeTarget("interactive");
    installUsageCacheOwner(target);
    target.fireDomContentLoaded();
    expect(usageCacheOwner(target)).toBe("native");

    // Entry evaluated again by a lazy chunk (before #892 lands): DCL already fired, still interactive.
    vi.resetModules();
    const copy = await import("./cache-owner.ts");
    copy.installUsageCacheOwner(target);
    expect(copy.usageCacheOwner(target)).toBe("native");

    const legacyPage = fakeTarget("interactive");
    runLegacyInjection(legacyPage);
    vi.resetModules();
    const legacyCopy = await import("./cache-owner.ts");
    legacyCopy.installUsageCacheOwner(legacyPage);
    expect(legacyCopy.usageCacheOwner(legacyPage)).toBe("legacy");
  });

  it("does nothing without a document", () => {
    const target: UsageCacheOwnerTarget = {};
    installUsageCacheOwner(target);
    expect(usageCacheOwner(target)).toBe("pending");
    expect(target.Pinkie).toBeUndefined();
  });
});
