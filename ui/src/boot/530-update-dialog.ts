// Boot step 530: K6: native update card (window.__pinkieUpdateDialog / __pinkieUpdateResult /
// __pinkieUpdateProgress, called by the desktop shells). Inert when the legacy
// laolao-update-dialog.js injection already owns them.
import { installUpdateDialog } from "../pages/config/update-dialog-boot.ts";

export function install(): void {
  installUpdateDialog();
}
