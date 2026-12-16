// Boot step 120: K6-17: low-priority prefetch hints for static same-origin routes.
import { installPageWarmup } from "../lib/page-warmup-boot.ts";

export function install(): void {
  installPageWarmup();
}
