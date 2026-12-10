// Boot step 375: K6: native Metre pixel cat on the composer edge; decides after DOMContentLoaded,
// inert when the legacy laolao-metre-cat.js injection is loaded.
import { installMetreCat } from "../lib/metre-cat-boot.ts";

export function install(): void {
  installMetreCat();
}
