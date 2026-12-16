// Boot step 180: K6: Metre keymap (? opens the shortcut overview, Windows / Linux Ctrl+B toggles the sidebar)
// and window.Pinkie.metreKeymap.groups for the overview; inert with the legacy injection.
import { installMetreKeymap } from "../lib/metre-keymap/metre-keymap-boot.ts";

export function install(): void {
  installMetreKeymap();
}
