// Boot step 580: K6: cron + connectors settings panels (window.__pinkieCapabilities; composer
// deep-research toggle is wired by #479); inert when legacy laolao-capabilities.js owns it.
import { installCapabilities } from "../lib/capabilities-cron/capabilities-boot.ts";

export function install(): void {
  installCapabilities();
}
