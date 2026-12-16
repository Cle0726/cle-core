// Boot step 200: K6: Metre's enter/leave cover on window.PinkieMetreTransition, called by the mode switcher
// (inert when the legacy laolao-metre-transition.js injection owns it).
import { installMetreTransition } from "../lib/metre-transition/metre-transition-boot.ts";

export function install(): void {
  installMetreTransition();
}
