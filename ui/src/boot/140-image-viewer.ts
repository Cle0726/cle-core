// Boot step 140: K6-15: image lightbox.
import { installImageViewer } from "../pages/chat/image-viewer-boot.ts";

export function install(): void {
  installImageViewer();
}
