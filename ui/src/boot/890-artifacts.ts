import { installArtifacts } from "../pages/chat/artifacts-boot.ts";
import { installLinkViewer } from "../pages/chat/link-viewer-boot.ts";

export function install(): void {
  // Both document-scoped overlay owners live beyond a single chat pane.
  installLinkViewer();
  installArtifacts();
}
