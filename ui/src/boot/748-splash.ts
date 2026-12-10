// Boot step 748: K6 native entry-splash controller for #laolao-splash
// (inert when absent or owned by the legacy laolao-splash.js).
import { installSplash } from "../lib/splash-recap/splash-boot.ts";

export function install(): void {
  installSplash();
}
