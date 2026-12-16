// Boot step 510: K6: Metre 底部像素画带 (window.Pinkie.metreBackdrop); decides at DOMContentLoaded and stays
// inert when the legacy laolao-metre-backdrop.js injection is loaded.
import { installMetreBackdrop } from "../lib/metre-backdrop/metre-backdrop-boot.ts";

export function install(): void {
  installMetreBackdrop();
}
