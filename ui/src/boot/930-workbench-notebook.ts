import { installWorkbenchStatus } from "../lib/workbench/status-bar-boot.ts";
import { installWorkbenchNotebook } from "../lib/workbench/workbench-notebook-boot.ts";

export function install(): void {
  installWorkbenchNotebook();
  installWorkbenchStatus();
}
