// Boot step 630: K6: sidebar auto-hide (收起后完全隐藏，左边缘留把手); inert while the legacy
// injection owns window.__pinkieSidebarAutohide.
import { installSidebarAutohide } from "../lib/sidebar-autohide/sidebar-autohide-boot.ts";

export function install(): void {
  installSidebarAutohide();
}
