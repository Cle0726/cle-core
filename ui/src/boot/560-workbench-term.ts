// Boot step 560: expose terminal logic, tab lifecycle and project search to the workbench shell.
// Each capability respects an existing owner independently.
import { installWorkbenchSearch } from "../lib/workbench/workbench-search-boot.ts";
import { installWorkbenchTabs } from "../lib/workbench/workbench-tabs-boot.ts";
import { installWorkbenchTerm } from "../lib/workbench/workbench-term-boot.ts";

export function install(): void {
  installWorkbenchTerm();
  installWorkbenchTabs();
  installWorkbenchSearch();
}
