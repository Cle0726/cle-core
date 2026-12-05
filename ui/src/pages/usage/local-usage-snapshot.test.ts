// Control UI module tests the local build-time/live usage gauge reconciliation helpers.
import { describe, expect, it } from "vitest";
import {
  addUnmergedRuntimeDelta,
  DEFAULT_LEGACY_USAGE_PRICING,
  estimateLegacyUsageCost,
  reconcileBuildFloorWithLiveSnapshot,
  summarizeSessionListUsage,
} from "./local-usage-snapshot.ts";

describe("reconcileBuildFloorWithLiveSnapshot", () => {
  it("returns null when both snapshots are absent", () => {
    expect(reconcileBuildFloorWithLiveSnapshot(null, null)).toBeNull();
    expect(reconcileBuildFloorWithLiveSnapshot(undefined, undefined)).toBeNull();
  });

  it("passes a lone snapshot through unmodified", () => {
    const only = { input: 10, output: 5 };
    expect(reconcileBuildFloorWithLiveSnapshot(only, null)).toBe(only);
    expect(reconcileBuildFloorWithLiveSnapshot(null, only)).toBe(only);
  });

  it("takes the larger of each counter instead of summing, to avoid double counting", () => {
    const result = reconcileBuildFloorWithLiveSnapshot(
      { input: 100, output: 50, cacheRead: 0, cacheWrite: 0, requests: 2, cost: 1 },
      { input: 40, output: 90, cacheRead: 0, cacheWrite: 0, requests: 5, cost: 0.5 },
    );
    expect(result).toMatchObject({
      input: 100,
      output: 90,
      cacheRead: 0,
      cacheWrite: 0,
      requests: 5,
      cost: 1,
      runtimeIncluded: true,
    });
  });

  it("leaves a counter null when neither side reports it as finite", () => {
    const result = reconcileBuildFloorWithLiveSnapshot({ input: 10 }, { output: 5 });
    expect(result?.cacheRead).toBeNull();
    expect(result?.cacheWrite).toBeNull();
    expect(result?.requests).toBeNull();
    expect(result?.cost).toBeNull();
  });

  it("prefers the build floor's quota and note, falling back to the live snapshot's", () => {
    const withBuildQuota = reconcileBuildFloorWithLiveSnapshot(
      { quota: "500", quotaNote: "from build" },
      { quota: "999", quotaNote: "from live" },
    );
    expect(withBuildQuota?.quota).toBe("500");
    expect(withBuildQuota?.quotaNote).toBe("from build");

    const withoutBuildQuota = reconcileBuildFloorWithLiveSnapshot(
      { quota: null },
      { quota: "999", quotaNote: "from live" },
    );
    expect(withoutBuildQuota?.quota).toBe("999");
    expect(withoutBuildQuota?.quotaNote).toBe("from live");
  });

  it("takes the max of updatedAt/sourceUpdatedAt timestamps", () => {
    const result = reconcileBuildFloorWithLiveSnapshot(
      { updatedAt: 100, sourceUpdatedAt: 100 },
      { updatedAt: 200 },
    );
    expect(result?.updatedAt).toBe(200);
    expect(result?.sourceUpdatedAt).toBe(200);
  });
});

describe("addUnmergedRuntimeDelta", () => {
  it("adds the runtime delta onto a base counter", () => {
    const result = addUnmergedRuntimeDelta({ input: 10 }, { input: 5 });
    expect(result.input).toBe(15);
  });

  it("falls back to the runtime delta alone when the base has no value", () => {
    const result = addUnmergedRuntimeDelta({}, { input: 5 });
    expect(result.input).toBe(5);
  });

  it("stays null when neither side has a finite value", () => {
    const result = addUnmergedRuntimeDelta({}, {});
    expect(result.input).toBeNull();
  });

  it("ignores the runtime delta entirely when passed null (already merged upstream)", () => {
    const result = addUnmergedRuntimeDelta({ input: 10 }, null);
    expect(result.input).toBe(10);
  });

  it("treats a non-finite runtime delta as absent rather than adding NaN", () => {
    const result = addUnmergedRuntimeDelta({ input: 10 }, { input: Number.NaN });
    expect(result.input).toBe(10);
  });
});

describe("estimateLegacyUsageCost", () => {
  it("passes a persistent (lifetime-scope) snapshot's cost straight through", () => {
    expect(estimateLegacyUsageCost({ persistent: true, cost: 4.5, input: 999 })).toBe(4.5);
    expect(estimateLegacyUsageCost({ persistent: true, cost: null })).toBeNull();
  });

  it("passes any existing finite cost through without re-estimating", () => {
    expect(estimateLegacyUsageCost({ cost: 2, input: 1_000_000, output: 1_000_000 })).toBe(2);
  });

  it("estimates from token counts at the default per-million-token rate", () => {
    const cost = estimateLegacyUsageCost({
      input: 1_000_000,
      output: 1_000_000,
      cacheRead: 1_000_000,
    });
    expect(cost).toBeCloseTo(
      DEFAULT_LEGACY_USAGE_PRICING.input +
        DEFAULT_LEGACY_USAGE_PRICING.output +
        DEFAULT_LEGACY_USAGE_PRICING.cacheRead,
      6,
    );
  });

  it("returns null when there is no real cost and the pricing table is all zero", () => {
    const cost = estimateLegacyUsageCost(
      { input: 1_000_000, output: 1_000_000 },
      { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    );
    expect(cost).toBeNull();
  });

  it("treats missing/non-finite token counts as zero rather than NaN", () => {
    const cost = estimateLegacyUsageCost({ input: undefined, output: Number.NaN });
    expect(cost).toBe(0);
  });
});

describe("summarizeSessionListUsage", () => {
  it("returns zero totals and a null cacheRead for an empty list", () => {
    expect(summarizeSessionListUsage([])).toEqual({ input: 0, output: 0, cacheRead: null });
  });

  it("sums input/output across sessions, tolerating camelCase and short field names", () => {
    const result = summarizeSessionListUsage([
      { inputTokens: 10, outputTokens: 20 },
      { input: 5, output: 7 },
    ]);
    expect(result.input).toBe(15);
    expect(result.output).toBe(27);
  });

  it("sums cacheRead across its three field-name aliases", () => {
    const result = summarizeSessionListUsage([
      { cacheRead: 3 },
      { cacheReadTokens: 4 },
      { cache_read_input_tokens: 5 },
    ]);
    expect(result.cacheRead).toBe(12);
  });

  it("keeps cacheRead null when not one session in the list reports it", () => {
    const result = summarizeSessionListUsage([{ inputTokens: 1 }, { inputTokens: 2 }]);
    expect(result.cacheRead).toBeNull();
  });

  it("ignores non-finite/missing token fields rather than throwing or producing NaN", () => {
    const result = summarizeSessionListUsage([{ inputTokens: "oops" as unknown as number }, {}]);
    expect(result.input).toBe(0);
    expect(result.output).toBe(0);
  });
});
