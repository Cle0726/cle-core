// Boot step 240: K6-17: install the native icon registry under window.PinkieIcons.
// Inert when a legacy injection already installed its own icons.
import { installPinkieIcons } from "../lib/pinkie-icons-boot.ts";

export function install(): void {
  installPinkieIcons();
}

// The independent page marks can be reused without claiming Pinkie.pageTools,
// whose legacy navigation and dialog APIs must remain available until migrated.
export { PAGE_ICON_PATHS, putPageIcon } from "../lib/icons-page-tools.ts";
