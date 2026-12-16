// The original shell owns the tabs and the toolbar. Keep one search sequence
// across side-panel renders, retiring it when the project changes.
import {
  renderResults,
  renderSearch,
  runSearch,
  type SearchContext,
  type SearchRunState,
  type SearchState,
  type TabState,
} from "./workbench-search.ts";

type Shell = Omit<
  SearchContext,
  "doc" | "tabs" | "search" | "runState" | "searchSoon" | "isCurrent" | "workbenchRoot"
> & {
  state: { tabs: TabState[]; search: SearchState; root: string; key: string };
  generation: () => number;
};
type Owner = { key: string; root: string; generation: number; run: SearchRunState };
const owners = new WeakMap<SearchState, Owner>();

export function renderProjectSearch(shell: Shell) {
  const { state, generation } = shell;
  const { search, key, root } = state;
  const revision = generation();
  let owner = owners.get(search);
  if (!owner || owner.key !== key || owner.root !== root || owner.generation !== revision) {
    if (owner) {
      clearTimeout(owner.run.timer);
      owner.run.disposeUndoSaveWatch?.();
      search.results = null;
      search.busy = false;
    }
    owner = { key, root, generation: revision, run: { value: 0 } };
    owners.set(search, owner);
  }
  const runState = owner.run;
  const isCurrent = () =>
    state.key === key &&
    state.root === root &&
    generation() === revision &&
    owners.get(search) === owner;
  if (!search.query) {
    clearTimeout(runState.timer);
    runState.value++;
    search.busy = false;
    search.results = null;
  }
  const ctx: SearchContext = {
    ...shell,
    doc: shell.sideBody.ownerDocument,
    search,
    runState,
    isCurrent,
    workbenchRoot: root,
    get tabs() {
      return state.tabs;
    },
    searchSoon() {
      if (!isCurrent()) {
        return;
      }
      // Invalidate immediately. A response for the previous query can arrive
      // during the debounce window, including while the user clicks Replace.
      clearTimeout(runState.timer);
      runState.value++;
      search.results = null;
      search.busy = false;
      renderResults(ctx);
      if (search.query) {
        runState.timer = setTimeout(() => void runSearch(ctx), 380);
      }
    },
  };
  renderSearch(ctx);
}

export function installWorkbenchSearch(
  target: Record<string, unknown> = globalThis as Record<string, unknown>,
) {
  const pinkie = target.Pinkie;
  if (!pinkie || typeof pinkie !== "object" || !("workbench" in pinkie)) {
    return false;
  }
  const bench = pinkie.workbench;
  if (!bench || typeof bench !== "object" || !Object.isExtensible(bench) || "search" in bench) {
    return false;
  }
  Object.defineProperty(bench, "search", {
    value: Object.freeze({ render: renderProjectSearch }),
    enumerable: true,
    configurable: true,
  });
  return true;
}
