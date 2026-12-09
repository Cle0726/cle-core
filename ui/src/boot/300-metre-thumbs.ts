// Boot step 300: K6-26: Metre composer thumbnails open in that lightbox (window.Pinkie.metreThumbs); decides at
// DOMContentLoaded and stays inert when the legacy laolao-metre-thumbs.js injection is loaded.
import { installMetreThumbs } from "../lib/metre-thumbs/metre-thumbs-boot.ts";

export function install(): void {
  installMetreThumbs();
}
