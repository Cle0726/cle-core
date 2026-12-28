import { installEnvPanel } from "../lib/env-panel/env-panel.ts";
import { installPermModeChip } from "../lib/perm-mode/perm-mode-chip.ts";

export function install(): void {
  installEnvPanel();
  // 和环境面板同一批模式、同一个网关入口，挂在这里，不另加一个启动文件。
  installPermModeChip();
}
