// Boot step 060: K6-17: prefetch hints for static same-origin routes.
import { installPageWarmup } from "../lib/page-warmup-boot.ts";

export function install(): void {
  installPageWarmup();
}
