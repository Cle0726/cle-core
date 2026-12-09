// Boot step 020: K6-17: answer prefers-reduced-motion from the app setting (设置 → 减少动效) instead of the
// OS flag, before any other boot reads it. Inert when a legacy injection owns window.__pinkieMotion.
import { installMotionPreference } from "../lib/motion-preference-boot.ts";

export function install(): void {
  installMotionPreference();
}
