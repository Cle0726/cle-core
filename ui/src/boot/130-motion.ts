// Boot step 130: K6-17: shared motion primitives on window.PinkieMotion (inert when a legacy injection owns it).
import { installPinkieMotion } from "../lib/motion-boot.ts";

export function install(): void {
  installPinkieMotion();
}
