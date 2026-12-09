// Boot step 720: K6 artifacts — artifact viewer, dialogs and library on window.Pinkie.
// Inert when the legacy injection already owns the artifact panels.
import { installArtifacts } from "../pages/chat/artifacts-boot.ts";

export function install(): void {
  installArtifacts();
}
