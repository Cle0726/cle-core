// Boot step 520: K6: native Metre timeline minimap rail (window.Pinkie.metreMinimap); inert when legacy injection owns it.
import { installMetreMinimap } from "../lib/metre-minimap/metre-minimap-boot.ts";

export function install(): void {
  installMetreMinimap();
}
