// Boot step 570: K6: Metre background-session completion notifier (window.Pinkie.metreNotify);
// inert when the legacy laolao-metre-notify.js injection already owns it.
import { installMetreNotify } from "../lib/metre-notify/metre-notify-boot.ts";

export function install(): void {
  installMetreNotify();
}
