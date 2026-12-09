// Boot step 360: K6: Metre empty-state prompt line + page entrance (window.__pinkieMetreHome; shared domWatch).
// Inert when the legacy laolao-metre-home.js injection already owns it.
import { installMetreHome } from "../lib/metre-home/metre-home-boot.ts";

export function install(): void {
  installMetreHome();
}
