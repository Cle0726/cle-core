import {
  createCodeEditorFeature,
  type CodeEditorFeature,
  type MonacoApi,
  type WorkbenchHost,
} from "./code-editor.ts";

const START = "__pinkieStartWorkbenchCode";
const READY = "__pinkieWorkbenchCode";
const WORKBENCH = "__pinkieWorkbench";
type Target = {
  [START]?: () => Promise<boolean>;
  [READY]?: boolean;
  [WORKBENCH]?: WorkbenchHost;
  monaco?: MonacoApi;
};

const activeFeatures = new WeakMap<Target, { host: WorkbenchHost; feature: CodeEditorFeature }>();
const retiredHosts = new WeakSet<WorkbenchHost>();

/** Dispose only the feature owned by this host, including imports still in flight. */
export function disposeWorkbenchCode(
  host: WorkbenchHost,
  target: Target = globalThis as Target,
): void {
  retiredHosts.add(host);
  const active = activeFeatures.get(target);
  if (active?.host === host) {
    activeFeatures.delete(target);
    active.feature.dispose();
    if (target[READY] === true) {
      delete target[READY];
    }
  }
}

// Ship the side-effect-free provider factory with its owner: an unavailable
// optional editor asset must not silently strip Run, AI and LSP from a live IDE.
// Monaco, its workers and the actual providers still start only on demand.
const bundledFeature = { createCodeEditorFeature };
type LoadFeature = () => Promise<typeof bundledFeature>;

// Called by either workbench owner after Monaco's local AMD loader finishes. Do not pull
// Monaco into the chat entry or start a second set of language providers.
export function installCodeEditorLoader(target: Target = globalThis as Target, load?: LoadFeature) {
  if (target[READY] || target[START]) {
    return false;
  }
  let pending: { host: WorkbenchHost; monaco: MonacoApi; promise: Promise<boolean> } | undefined;
  async function mount(workbench: WorkbenchHost, monaco: MonacoApi) {
    let feature: CodeEditorFeature | undefined;
    try {
      const factory = (await load?.().catch(() => bundledFeature)) ?? bundledFeature;
      if (
        retiredHosts.has(workbench) ||
        target[WORKBENCH] !== workbench ||
        target.monaco !== monaco
      ) {
        return false;
      }
      if (target[READY]) {
        return true;
      }
      feature = factory.createCodeEditorFeature({ workbench, monaco });
      feature.mount();
      activeFeatures.set(target, { host: workbench, feature });
      target[READY] = true;
      return true;
    } catch {
      // An incompatible Monaco must leave the legacy owner usable.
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
    if (
      !wb ||
      retiredHosts.has(wb) ||
      !monaco ||
      !wb.extraStatus ||
      !wb.tabActions ||
      !wb.state?.tabs
    ) {
      return Promise.resolve(false);
    }
    // Share an import only with the owner that can actually consume it.
    // A retired host's eventual completion must not clear the newer attempt.
    if (pending?.host !== wb || pending.monaco !== monaco) {
      const promise = mount(wb, monaco).finally(() => {
        if (pending?.promise === promise) {
          pending = undefined;
        }
      });
      pending = { host: wb, monaco, promise };
    }
    return pending.promise;
  };
  return true;
}
