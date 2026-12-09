// Boot step 240: K6-17: install the native icon registry under window.PinkieIcons.
// Inert when a legacy injection already installed its own icons.
import { installPinkieIcons } from "../lib/pinkie-icons-boot.ts";

export function install(): void {
  installPinkieIcons();
}
