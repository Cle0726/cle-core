import type { CodeEditorFeature, MonacoApi, WorkbenchHost } from "./code-editor.ts";

const START = "__pinkieStartWorkbenchCode";
const READY = "__pinkieWorkbenchCode";
const WORKBENCH = "__pinkieWorkbench";
type Target = {
  [START]?: () => Promise<boolean>;
  [READY]?: boolean;
  [WORKBENCH]?: WorkbenchHost;
  monaco?: MonacoApi;
};

const loadFeature = () => import("./code-editor.ts");

// Called by the code injection after Monaco's AMD loader finishes. Do not pull
// the IDE into the chat entry chunk or start a second set of language providers.
export function installCodeEditorLoader(target: Target = globalThis as Target, load = loadFeature) {
  if (target[READY] || target[START]) {
    return false;
  }
  let pending: Promise<boolean> | undefined;
  async function mount(workbench: WorkbenchHost, monaco: MonacoApi) {
    let feature: CodeEditorFeature | undefined;
    try {
      const { createCodeEditorFeature } = await load();
      if (target[READY]) {
        return true;
      }
      if (target[WORKBENCH] !== workbench || target.monaco !== monaco) {
        return false;
      }
      feature = createCodeEditorFeature({ workbench, monaco });
      feature.mount();
      target[READY] = true;
      return true;
    } catch {
      // A missing chunk or an unsupported Monaco must leave the legacy owner usable.
      feature?.dispose();
      return false;
    }
  }
  target[START] = () => {
    if (target[READY]) {
      return Promise.resolve(true);
    }
    const wb = target[WORKBENCH],
      monaco = target.monaco;
    if (!wb || !monaco || !wb.extraStatus || !wb.tabActions || !wb.state?.tabs) {
      return Promise.resolve(false);
    }
    pending ??= mount(wb, monaco).finally(() => {
      pending = undefined;
    });
    return pending;
  };
  return true;
}
