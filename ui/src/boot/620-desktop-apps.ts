// Boot step 620: K6: native desktop apps surface; inert with the legacy injection.
import { installDesktopApps } from "../pages/chat/desktop-apps-boot.ts";

export function install(): void {
  installDesktopApps();
}
