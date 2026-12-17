import { afterEach, describe, expect, it } from "vitest";
import { installUsageSnapshotBoot } from "./local-usage-snapshot-boot.ts";

describe("local-usage-snapshot-boot", () => {
  afterEach(() => {
    delete (window as unknown as { Pinkie?: Record<string, unknown> }).Pinkie;
  });

  it("publishes a frozen window.Pinkie.usageSnapshot API with reconciliation and cost helpers", () => {
    const api = installUsageSnapshotBoot();
    expect(api).not.toBeNull();
    expect(Object.isFrozen(api)).toBe(true);
    expect((window as unknown as { Pinkie?: Record<string, unknown> }).Pinkie?.usageSnapshot).toBe(
      api,
    );

    const reconciled = api!.reconcileBuildFloorWithLiveSnapshot(
      { input: 1000, output: 200, updatedAt: 10 },
      { input: 800, output: 500, updatedAt: 20 },
    );
    expect(reconciled).toMatchObject({
      input: 1000,
      output: 500,
      updatedAt: 20,
      runtimeIncluded: true,
    });

    const delta = api!.addUnmergedRuntimeDelta({ input: 100 }, { input: 50, output: 20 });
    expect(delta.input).toBe(150);
    expect(delta.output).toBe(20);

    expect(api!.estimateLegacyUsageCost({ input: 1_000_000, output: 0 })).toBeCloseTo(
      api!.DEFAULT_LEGACY_USAGE_PRICING.input,
      6,
    );

    expect(
      api!.summarizeSessionListUsage([
        { inputTokens: 100, outputTokens: 20, cacheReadTokens: 5 },
        { input: 50, output: 10 },
      ]),
    ).toEqual({ input: 150, output: 30, cacheRead: 5 });
  });

  it("stays inert when window.Pinkie.usageSnapshot is already owned", () => {
    const existing = Object.freeze({ owner: "legacy" });
    (window as unknown as { Pinkie?: Record<string, unknown> }).Pinkie = {
      usageSnapshot: existing,
    };
    expect(installUsageSnapshotBoot()).toBeNull();
    expect((window as unknown as { Pinkie?: Record<string, unknown> }).Pinkie?.usageSnapshot).toBe(
      existing,
    );
  });

  it("returns null when no window is supplied", () => {
    expect(installUsageSnapshotBoot(null)).toBeNull();
  });
});
