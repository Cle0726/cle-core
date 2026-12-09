// Boot step 190: K6: Metre whole-page moments on window.PinkieMetreStage (turn/lights/melody/lowStaff), called by
// the Metre home and backdrop scripts (inert when the legacy laolao-metre-stagefx.js injection owns it).
import { installMetreStageFx } from "../lib/metre-stagefx/metre-stagefx-boot.ts";

export function install(): void {
  installMetreStageFx();
}
