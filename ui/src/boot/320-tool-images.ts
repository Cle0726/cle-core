// Boot step 320: K6: native tool image strip (pinkie.toolTrace.list thumbnails on process rows).
// Inert when the legacy laolao-tool-images.js injection is loaded.
import { installToolImages } from "../pages/chat/tool-images-boot.ts";

export function install(): void {
  installToolImages();
}
