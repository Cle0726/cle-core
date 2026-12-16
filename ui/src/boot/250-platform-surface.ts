// Boot step 250: K6-17: publish the WebGL renderer classification on window.__pinkieSurface.
// Inert when a legacy injection already owns it.
import { installPlatformSurface } from "../lib/platform-surface-boot.ts";

export function install(): void {
  installPlatformSurface();
}
