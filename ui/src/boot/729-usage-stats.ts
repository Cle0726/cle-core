// Boot step 729: K6 usage capsule — top-bar cumulative usage capsule
// (window.__cleKkUsageStatsInitialized / window.__laolaoUsage).
// Inert when a legacy injection already owns it.
import { installUsageStats } from "../lib/usage-capsule/usage-capsule-boot.ts";

export function install(): void {
  installUsageStats();
}
