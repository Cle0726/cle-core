// Boot step 560: K6-25: publish the native per-session terminal logic on window.Pinkie.workbench.term
// (read synchronously by laolao-workbench.js). Inert when laolao-workbench-term.js owns it.
import { installWorkbenchTerm } from "../lib/workbench/workbench-term-boot.ts";

export function install(): void {
  installWorkbenchTerm();
}
