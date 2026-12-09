// Boot step 350: K6: Pinkie-voiced error/warning notices with a "原文" toggle (shared domWatch observer).
// Inert when the legacy laolao-biqi-notices.js injection already owns window.__pinkieBiqiNotices.
import { installBiqiNotices } from "../pages/chat/biqi-notices-boot.ts";

export function install(): void {
  installBiqiNotices();
}
