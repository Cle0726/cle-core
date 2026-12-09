// Boot step 090: K6-17: native quiet scheduler on window.__pinkieQuiet (Metre suspend/resume); must precede installRest.
// Inert when a legacy injection owns it.
import { installQuiet } from "../lib/quiet-boot.ts";

export function install(): void {
  installQuiet();
}
