// Boot step 110: K6: 进阶调节 dialog & rail entry behind window.__pinkiePowerNative (inert when legacy owns window.__pinkiePower).
import { installPowerSettings } from "../pages/config/power-settings-boot.ts";

export function install(): void {
  installPowerSettings();
}
