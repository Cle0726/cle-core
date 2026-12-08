// Boot step 170: K6-2d: window.PinkieSessionList bridge.
import { installSessionListBridge } from "../lib/session-list-boot.ts";

export function install(): void {
  installSessionListBridge();
}
