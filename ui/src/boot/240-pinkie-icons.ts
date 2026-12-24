// Boot step 240: K6-17: install the native icon registry under window.PinkieIcons.
// Inert when a legacy injection already installed its own icons.
import { installPageTools } from "../lib/icons-page-tools.ts";
import { installPinkieIcons } from "../lib/pinkie-icons-boot.ts";

export function install(): void {
  installPinkieIcons();
  installPageTools();
}

// The stateless mark helper stays reusable independently from the global page-tools boot.
export { PAGE_ICON_PATHS, putPageIcon } from "../lib/icons-page-tools.ts";
