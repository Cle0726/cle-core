import {
  closeAllTabs,
  closeTab,
  openDiffTab,
  openFile,
  pinTab,
  persistTabs,
  restoreTabs,
  updateTabsOverflow,
  type CloseAllTabsContext,
  type CloseTabContext,
} from "./workbench.ts";

type Editor = { getModel(): unknown; setModel(value: null): void };
type CloseHost = Omit<CloseTabContext, "clearEditorModelIfActive"> & { editor: Editor | null };
type ClearHost = Omit<CloseAllTabsContext, "clearEditorModelIfActive" | "clearDiffModel"> & {
  editor: Editor | null;
  diffEditor: Editor | null;
};

function detach(editor: Editor | null): CloseTabContext["clearEditorModelIfActive"] {
  return (tab) => {
    if (editor && tab.model && editor.getModel() === tab.model) {
      editor.setModel(null);
    }
  };
}

// Pass live shell handles per action. Neither the editor nor the session is
// guaranteed to exist when the boot registry first runs.
export const tabLifecycle = Object.freeze({
  openFile,
  pinTab,
  persistTabs,
  restoreTabs,
  updateTabsOverflow,
  openDiffTab,
  closeTab(host: CloseHost, path: string, force?: boolean) {
    closeTab({ ...host, clearEditorModelIfActive: detach(host.editor) }, path, force);
  },
  closeAllTabs(host: ClearHost, force?: boolean) {
    closeAllTabs(
      {
        ...host,
        clearEditorModelIfActive: detach(host.editor),
        clearDiffModel: () => {
          if (host.diffEditor?.getModel()) {
            host.diffEditor.setModel(null);
          }
        },
      },
      force,
    );
  },
});

export function installWorkbenchTabs(
  target: Record<string, unknown> = globalThis as unknown as Record<string, unknown>,
) {
  const pinkie = target.Pinkie;
  if (!pinkie || typeof pinkie !== "object" || !("workbench" in pinkie)) {
    return false;
  }
  const bench = pinkie.workbench;
  if (
    !bench ||
    typeof bench !== "object" ||
    !Object.isExtensible(bench) ||
    "tabLifecycle" in bench
  ) {
    return false;
  }
  Object.defineProperty(bench, "tabLifecycle", {
    value: tabLifecycle,
    enumerable: true,
    configurable: true,
  });
  return true;
}
