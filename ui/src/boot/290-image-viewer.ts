// Boot step 290: K6-15: native image lightbox (window.__laolaoImageViewer bridge); inert when the
// legacy injection already owns it.
import { installImageViewer } from "../pages/chat/image-viewer-boot.ts";

export function install(): void {
  installImageViewer();
}
