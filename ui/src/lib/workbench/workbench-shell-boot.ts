/**
 * K6 workbench-shell boot: exposes the native panel/terminal bridge
 * (`workbench-panel-term.ts`), SCM & extensions helpers (`workbench-scm-ext.ts`),
 * shell orchestration (`workbench-shell.ts`), and workspace-focus classifier
 * (`workspace-focus.ts`) on `window.Pinkie.workbench`.
 *
 * Follows the exact non-destructive slot contract established by
 * `workbench-term-boot.ts`, `workbench-tabs-boot.ts`, and
 * `workbench-search-boot.ts`: each slot (`panelTerm`, `scmExt`, `shell`,
 * `workspaceFocus`) respects an existing owner independently and never
 * overwrites legacy or previously registered handlers.
 */
import {
  createWorkbenchTerminalBridge,
  handleExtensionJobEvent,
  renderExtList,
  renderExtensions,
  renderPanel,
} from "./workbench-panel-term.ts";
import {
  extButton,
  extIcon,
  extRow,
  projectLanguages,
  recommended,
  renderScm,
  updateExtBadge,
} from "./workbench-scm-ext.ts";
import {
  askAboutFile,
  askPinkie,
  buildCommands,
  createQuickOpenState,
  createToolArgsStore,
  createWorkbenchApi,
  createWorkbenchResizeSync,
  followAgent,
  fuzzy,
  hideMenu,
  hideNotice,
  hideQuick,
  highlight,
  insertIntoComposer,
  installKeyboardShortcuts,
  previewInBrowser,
  relativePath,
  renderAll,
  resolveChatPath,
  showBar,
  showMenu,
  showNotice,
  wireMenuDismissal,
} from "./workbench-shell.ts";
import {
  FOCUS_COPY,
  SECTION_LABELS,
  classifyPath,
  computeFocus,
  createWorkspaceFocusController,
  isExtra,
  isMissingBadge,
  isSystemName,
  isSystemPath,
  parseRowPath,
  sectionKind,
  toggleLabel,
} from "./workspace-focus.ts";

export const workbenchPanelTerm = Object.freeze({
  renderExtensions,
  renderExtList,
  handleExtensionJobEvent,
  createWorkbenchTerminalBridge,
  renderPanel,
});

export const workbenchScmExt = Object.freeze({
  renderScm,
  projectLanguages,
  recommended,
  updateExtBadge,
  extIcon,
  extButton,
  extRow,
});

export const workbenchShell = Object.freeze({
  insertIntoComposer,
  askAboutFile,
  previewInBrowser,
  resolveChatPath,
  fuzzy,
  highlight,
  buildCommands,
  createQuickOpenState,
  hideQuick,
  hideMenu,
  showMenu,
  wireMenuDismissal,
  showNotice,
  showBar,
  hideNotice,
  installKeyboardShortcuts,
  renderAll,
  relativePath,
  createToolArgsStore,
  followAgent,
  createWorkbenchResizeSync,
  createWorkbenchApi,
  askPinkie,
});

export const workbenchWorkspaceFocus = Object.freeze({
  SECTION_LABELS,
  FOCUS_COPY,
  parseRowPath,
  isSystemName,
  isSystemPath,
  classifyPath,
  isMissingBadge,
  sectionKind,
  isExtra,
  toggleLabel,
  computeFocus,
  createWorkspaceFocusController,
});

const SLOTS = [
  ["panelTerm", workbenchPanelTerm],
  ["scmExt", workbenchScmExt],
  ["shell", workbenchShell],
  ["workspaceFocus", workbenchWorkspaceFocus],
] as const;

export function installWorkbenchShell(
  target: Record<string, unknown> = globalThis as unknown as Record<string, unknown>,
): boolean {
  const pinkie = target.Pinkie;
  if (!pinkie || typeof pinkie !== "object" || !("workbench" in pinkie)) {
    return false;
  }
  const bench = (pinkie as Record<string, unknown>).workbench;
  if (!bench || typeof bench !== "object" || !Object.isExtensible(bench)) {
    return false;
  }
  let installedAny = false;
  for (const [key, value] of SLOTS) {
    if (!(key in bench)) {
      Object.defineProperty(bench, key, {
        value,
        enumerable: true,
        configurable: true,
      });
      installedAny = true;
    }
  }
  return installedAny;
}
