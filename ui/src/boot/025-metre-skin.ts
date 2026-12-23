import { installMetreInteraction } from "../lib/metre-interaction/metre-interaction-boot.ts";
import { installMetreSkin } from "../lib/metre-skin/metre-skin-boot.ts";

export function install(): void {
  installMetreSkin();
  installMetreInteraction();
}
