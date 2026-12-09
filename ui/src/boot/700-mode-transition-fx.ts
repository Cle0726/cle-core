// Boot step 690: K6 mode transition FX — canvas/WebGL particles between modes on
// window.PinkieModeTransitionFx. Inert when the legacy injection owns the effect.
import { installModeTransitionFx } from "../lib/mode-transition/mode-transition-boot.ts";

export function install(): void {
  installModeTransitionFx();
}
