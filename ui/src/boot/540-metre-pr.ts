// Boot step 540: K6: Metre「PR」page (审查 / 跟进 / 合并) + workbench status-bar item (Pinkie.metrePr);
// inert when the legacy laolao-metre-pr injection already owns it.
import { installMetrePr } from "../lib/metre-pr/metre-pr-boot.ts";

export function install(): void {
  installMetrePr();
}
