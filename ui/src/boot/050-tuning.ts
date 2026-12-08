// Boot step 050: K6-17: window.PinkieTuning store.
import { installPinkieTuning } from "../lib/tuning-config-boot.ts";

export function install(): void {
  installPinkieTuning();
}
