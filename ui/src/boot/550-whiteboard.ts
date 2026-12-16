// Boot step 550: K6: Thinking-mode collaborative whiteboard (window.Pinkie.whiteboard);
// inert when the legacy laolao-whiteboard.js injection already owns it.
import { installWhiteboard } from "../pages/chat/whiteboard-boot.ts";

export function install(): void {
  installWhiteboard();
}
