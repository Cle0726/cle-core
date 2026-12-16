import { installUsageStats } from "../lib/usage-capsule/usage-capsule-boot.ts";

export function install(): void {
  installUsageStats();
}
