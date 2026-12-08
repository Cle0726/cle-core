// Boot step 120: K6-17: window.__pinkieSurface.
import { installPlatformSurface } from "../lib/platform-surface-boot.ts";

export function install(): void {
  installPlatformSurface();
}
