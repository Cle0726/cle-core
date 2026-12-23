// Publish the existing compatibility bridge before cmdout/tool-images boot.
// Chat tool cards are lazy-loaded and cannot be the first owner.
import { installToolKind } from "../pages/chat/tool-kind-bridge.ts";

export function install(): void {
  installToolKind(window);
}
