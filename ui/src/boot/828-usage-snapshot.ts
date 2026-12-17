// Boot step 828: K6: publish local-usage-snapshot reconciliation helpers on window.Pinkie.usageSnapshot.
import { installUsageSnapshotBoot } from "../pages/usage/local-usage-snapshot-boot.ts";

export function install(): void {
  installUsageSnapshotBoot();
}
