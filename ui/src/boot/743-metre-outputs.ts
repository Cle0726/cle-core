// Boot step 743: K6 Metre workbench 「本会话文件」 + 「文件 N」 status item
// (window.Pinkie.metreOutputs); inert when a legacy injection owns it.
import { installMetreOutputs } from "../lib/metre-outputs/metre-outputs-boot.ts";

export function install(): void {
  installMetreOutputs();
}
