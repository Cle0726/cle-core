// K6 R5① publishes the row API even if the outputs page is already owned.
// Boot step 743: K6 Metre workbench 「本会话文件」 + 「文件 N」 status item
// (window.Pinkie.metreOutputs); inert when a legacy injection owns it.
import { installMetreFileRows } from "../lib/metre-files/file-rows.ts";
import { installMetreOutputs } from "../lib/metre-outputs/metre-outputs-boot.ts";

export function install(): void {
  installMetreOutputs();
  installMetreFileRows();
}
