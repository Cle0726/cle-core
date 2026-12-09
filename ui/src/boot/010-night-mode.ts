// Boot step 010: K6-17: keep html[data-pinkie-night] in step with the native theme before first paint.
// Inert when a legacy injection already installed window.__pinkieNight.
import { installNightMode } from "../lib/night-mode-boot.ts";

export function install(): void {
  installNightMode();
}
