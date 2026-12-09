// Boot step 744: K6 workbench .ipynb view on window.__pinkieNotebook
// (+ Pinkie.workbenchNotebook); inert when a legacy injection owns it.
import { installWorkbenchNotebook } from "../lib/workbench/workbench-notebook-boot.ts";

export function install(): void {
  installWorkbenchNotebook();
}
