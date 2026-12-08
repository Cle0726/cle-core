// Boot step 030: K6: window.Pinkie.domWatch helpers.
import { installDomWatch } from "../lib/dom-watch/dom-watch-boot.ts";

export function install(): void {
  installDomWatch();
}
