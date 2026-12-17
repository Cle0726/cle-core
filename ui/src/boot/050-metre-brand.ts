// Boot step 050: K6: Metre brand home-mark and brand overlay on window.__pinkieMetreBrand (inert when legacy owns it).
import { installMetreBrand } from "../lib/metre-brand/metre-brand-boot.ts";

export function install(): void {
  installMetreBrand();
}
