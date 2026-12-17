// Boot step 400: N11b: native metre-preview chips (window.Pinkie.metrePreview); decides at
// DOMContentLoaded and stays inert when the legacy laolao-metre-preview.js injection owns it.
import { installMetrePreview } from "../pages/chat/metre-preview-boot.ts";

export function install(): void {
  installMetrePreview();
}
