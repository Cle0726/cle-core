// Boot step 715: K6 material preview — the shared-material preview window on
// window.Pinkie.materialPreview. Inert when the legacy injection owns the panel.
import { installMaterialPreview } from "../pages/config/material-preview-boot.ts";

export function install(): void {
  installMaterialPreview();
}
