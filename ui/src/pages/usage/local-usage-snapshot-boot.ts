// Boot adapter for pages/usage/local-usage-snapshot.ts (K6, laolao-usage-stats.js
// build-floor vs. live-snapshot reconciliation and legacy cost helpers).
// Publishes a frozen API under window.Pinkie.usageSnapshot before 830-usage-stats.ts;
// stays inert when already owned, with zero new window.__* globals.

import {
  DEFAULT_LEGACY_USAGE_PRICING,
  addUnmergedRuntimeDelta,
  estimateLegacyUsageCost,
  reconcileBuildFloorWithLiveSnapshot,
  summarizeSessionListUsage,
  type ReconciledUsageSnapshot,
  type UsageSnapshot,
} from "./local-usage-snapshot.ts";

export interface PinkieUsageSnapshotApi {
  readonly version: 1;
  readonly DEFAULT_LEGACY_USAGE_PRICING: typeof DEFAULT_LEGACY_USAGE_PRICING;
  readonly reconcileBuildFloorWithLiveSnapshot: typeof reconcileBuildFloorWithLiveSnapshot;
  readonly addUnmergedRuntimeDelta: typeof addUnmergedRuntimeDelta;
  readonly estimateLegacyUsageCost: typeof estimateLegacyUsageCost;
  readonly summarizeSessionListUsage: typeof summarizeSessionListUsage;
}

export type { ReconciledUsageSnapshot, UsageSnapshot };

type PinkieHostWindow = {
  Pinkie?: Record<string, unknown>;
};

export function installUsageSnapshotBoot(
  win: PinkieHostWindow | null = typeof window !== "undefined"
    ? (window as unknown as PinkieHostWindow)
    : null,
): PinkieUsageSnapshotApi | null {
  if (!win) {
    return null;
  }
  const pinkie = (win.Pinkie ??= {});
  if (pinkie.usageSnapshot) {
    return null;
  }
  const api: PinkieUsageSnapshotApi = Object.freeze({
    version: 1,
    DEFAULT_LEGACY_USAGE_PRICING,
    reconcileBuildFloorWithLiveSnapshot,
    addUnmergedRuntimeDelta,
    estimateLegacyUsageCost,
    summarizeSessionListUsage,
  });
  pinkie.usageSnapshot = api;
  return api;
}
