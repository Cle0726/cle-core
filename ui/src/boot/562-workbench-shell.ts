// Boot step 562: expose workbench panel/terminal bridge, SCM/extensions,
// shell orchestration, and workspace-focus helpers under Pinkie.workbench.
import { installWorkbenchShell } from "../lib/workbench/workbench-shell-boot.ts";

export function install(): void {
  installWorkbenchShell();
}
