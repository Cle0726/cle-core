// Boot step 610: K6: monthly recap card on startup home & settings (replaces laolao-recap.js);
// zero new window.__* globals, DOM-idempotent with the legacy injection.
import { installRecap } from "../lib/splash-recap/recap-boot.ts";

export function install(): void {
  installRecap();
}
