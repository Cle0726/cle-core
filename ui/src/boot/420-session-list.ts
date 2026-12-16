// Boot step 420: K6-2d: install the native session-list compat bridge under window.PinkieSessionList.
// Inert while a legacy injection (or a future real implementation) already owns it.
import { installSessionListBridge } from "../lib/session-list-boot.ts";
import { offerSessionCards } from "../pages/chat/session-card-runtime.ts";

export function install(): void {
  installSessionListBridge();
  offerSessionCards();
}
