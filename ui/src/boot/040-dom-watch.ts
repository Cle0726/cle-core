// Boot step 040: K6: publish the typed observer/timer helpers on window.Pinkie.domWatch.
// Inert when a legacy injection already installed its own.
import { installDomWatch } from "../lib/dom-watch/dom-watch-boot.ts";

export function install(): void {
  installDomWatch();
}
