// Boot step 375: K6: native Metre pixel cat on the composer edge; decides after DOMContentLoaded,
// inert when the legacy laolao-metre-cat.js injection is loaded.
import { installMetreCat } from "../lib/metre-cat-boot.ts";
import { installMetreCatFrames } from "../lib/metre-cat-frames/metre-cat-frames-boot.ts";
import { installMetrePrompts } from "../lib/metre-prompts/metre-prompts-boot.ts";

export function install(): void {
  // Publish the data contracts synchronously, before deferred legacy consumers.
  installMetreCatFrames();
  installMetrePrompts();
  installMetreCat();
}
