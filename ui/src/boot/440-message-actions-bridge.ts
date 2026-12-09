// Boot step 440: K6-6: native window.__pinkieMessageActions compat bridge (historyItem / reloadHistory / paint
// for the injections that still read it); decides at DOMContentLoaded and stays inert while the
// legacy laolao-message-actions.js owns it.
import { installMessageActionsBridge } from "../pages/chat/message-actions-bridge.ts";

export function install(): void {
  installMessageActionsBridge();
}
