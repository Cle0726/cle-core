// Boot step 640: K6: Metre 置顶消息 (per-message「置顶」key + 「已置顶 N 条」bar, window.Pinkie.metre.pins);
// decides at DOMContentLoaded and stays inert when the legacy laolao-metre-pins.js injection ran.
import { installMetrePins } from "../lib/metre-pins/metre-pins-boot.ts";

export function install(): void {
  installMetrePins();
}
