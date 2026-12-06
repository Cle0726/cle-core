export type {
  CloseTabResult,
  WorkbenchTab,
  WorkbenchTabInput,
  WorkbenchTabKind,
  WorkbenchTabsState,
} from "./workbench-tabs-store.js";
export {
  activateWorkbenchTab,
  closeWorkbenchTab,
  createEmptyWorkbenchTabsState,
  openWorkbenchTab,
  sanitizeWorkbenchPath,
  setWorkbenchTabDirty,
} from "./workbench-tabs-store.js";

export type { WorkbenchShortcutGuardDeps } from "./workbench-shortcut-guard.js";
export { createWorkbenchShortcutGuard } from "./workbench-shortcut-guard.js";

export type {
  WorkbenchTabCloseEventDetail,
  WorkbenchTabSelectEventDetail,
} from "./metre-workbench-pane.js";
export { MetreWorkbenchPane } from "./metre-workbench-pane.js";
