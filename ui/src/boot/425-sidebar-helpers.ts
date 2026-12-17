// Boot step 425: K6-26: publish the 8 pure laolao-sidebar helper modules under window.Pinkie.sidebarHelpers.
import { installSidebarHelpersBoot } from "../pages/chat/sidebar-helpers-boot.ts";

export function install(): void {
  installSidebarHelpersBoot();
}
