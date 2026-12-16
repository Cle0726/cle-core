import { expect, it, vi } from "vitest";
import type { Tab } from "./types.ts";
import { installWorkbenchTabs, tabLifecycle as tabs } from "./workbench-tabs-boot.ts";
import { createInitialWorkbenchState, createStore } from "./workbench.ts";

function fixture() {
  const state = createInitialWorkbenchState(
    createStore({ getItem: () => null, setItem: () => {} }),
  );
  const model = {};
  const file: Tab = { path: "a.js", name: "a.js", kind: "text", model, pinned: false };
  const diff: Tab = {
    path: "diff:a.js",
    name: "changes",
    kind: "diff",
    pinned: true,
    source: file.path,
    modified: model,
    modifiedOwned: false,
    original: {},
  };
  state.tabs.push(file, diff);
  state.active = diff.path;
  const events: string[] = [];
  const editor = { getModel: () => model, setModel: vi.fn(() => events.push("editor")) };
  const diffEditor = { getModel: () => diff, setModel: vi.fn(() => events.push("diff")) };
  const host = {
    state,
    editor,
    diffEditor,
    platform: { isMac: false },
    confirmTwice: vi.fn(() => false),
    disposeTab: (tab: Tab) => events.push(tab.path),
    activate: vi.fn(async (path: string) => {
      state.active = path;
    }),
    renderTabs: vi.fn(),
    renderCrumbs: vi.fn(),
    renderWelcome: vi.fn(),
    renderStatus: vi.fn(),
    renderTree: vi.fn(),
    persistTabs: vi.fn(),
  };
  return { state, file, diff, events, host };
}

it("publishes once without replacing other owners or frozen namespaces", () => {
  const workbench = { term: {} };
  expect(installWorkbenchTabs({ Pinkie: { workbench } })).toBe(true);
  expect(workbench).toMatchObject({ tabLifecycle: tabs });
  expect(installWorkbenchTabs({ Pinkie: { workbench } })).toBe(false);
  for (const other of [null, Object.freeze({}), { tabLifecycle: "legacy" }]) {
    expect(installWorkbenchTabs({ Pinkie: { workbench: other } })).toBe(false);
  }
});
it("protects a borrowed preview and pins the replacement without reopening it", async () => {
  const { host, state, events } = fixture();
  await tabs.openFile(host, "dir/b.js", { preview: true });
  expect(events).toEqual([]);
  expect(state.tabs.map((t) => t.path)).toEqual(["a.js", "diff:a.js", "dir/b.js"]);
  expect(tabs.pinTab(state, "dir/b.js")).toBe(true);
  expect(tabs.pinTab(state, "dir/b.js")).toBe(false);
  await tabs.openFile(host, "a.js", { pinned: true, line: 3 });
  expect(state.tabs[0].pinned).toBe(true);
  expect(host.activate).toHaveBeenLastCalledWith("a.js", { pinned: true, line: 3 });
});
it("only reuses clean unpinned previews and forwards activation errors", async () => {
  const { host, state, file, events } = fixture();
  state.tabs = [file];
  await tabs.openFile(host, "other", { preview: true });
  expect(events).toEqual(["a.js"]);
  state.tabs[0].dirty = true;
  host.activate.mockRejectedValueOnce(new Error("failed"));
  await expect(tabs.openFile(host, "next", { preview: true })).rejects.toThrow("failed");
  expect(state.tabs.map((t) => t.path)).toEqual(["other", "next"]);
});
it("checks confirmation before retiring related comparisons and closes the editor last", () => {
  const { host, state, file, diff, events } = fixture();
  file.dirty = true;
  state.tabs.unshift({ ...diff, path: "disk:a.js" });
  tabs.closeTab(host, file.path);
  expect(events).toEqual([]);
  expect(host.confirmTwice).toHaveBeenCalledWith("close:a.js", expect.stringContaining("Ctrl+S"));
  tabs.closeTab(host, file.path, true);
  expect(events).toEqual(["disk:a.js", "diff:a.js", "editor", "a.js"]);
  expect(state.active).toBe("");
  expect(host.renderWelcome).toHaveBeenCalledOnce();
  expect(host.persistTabs).toHaveBeenCalledOnce();
});
it("selects a remaining tab without disposing an independent comparison", () => {
  const { host, state, file, diff } = fixture();
  state.tabs.push({ ...diff, path: "diff:b.js", modified: {}, modifiedOwned: true });
  tabs.closeTab(host, file.path);
  expect(state.active).toBe("diff:b.js");
  expect(state.tabs).toHaveLength(1);
});
it("detaches the active diff before bulk disposal and skips persistence on session switch", () => {
  const { host, state, events } = fixture();
  tabs.closeAllTabs(host, true);
  expect(events).toEqual(["diff", "editor", "a.js", "diff:a.js"]);
  expect(state.tabs).toEqual([]);
  expect(host.persistTabs).not.toHaveBeenCalled();
});
it("closes pending tabs before either editor is created", () => {
  const { state, host } = fixture();
  state.tabs = [{ path: "loading", name: "loading", kind: "pending", pinned: true }];
  tabs.closeAllTabs({ ...host, editor: null, diffEditor: null });
  expect(host.persistTabs).toHaveBeenCalledOnce();
});
it("replaces an existing diff just once and activates its new models", async () => {
  const { state, host, events, diff } = fixture();
  const spec = {
    id: diff.path,
    title: "A",
    source: "a.js",
    original: {},
    modified: {},
    modifiedOwned: true,
  };
  await tabs.openDiffTab(host, spec);
  expect(events).toEqual([diff.path]);
  expect(state.tabs).toHaveLength(2);
  expect(state.tabs[1].modified).toBe(spec.modified);
  expect(host.activate).toHaveBeenCalledWith(diff.path);
});

it("round trips only file tabs and selects the first file when a comparison was active", () => {
  const data = new Map<string, string>();
  const store = createStore({
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    },
  });
  const { state } = fixture();
  state.root = "/repo";
  state.active = "diff:a.js";
  state.expanded.add("src");
  tabs.persistTabs(store, state);
  expect(store.get("expanded./repo", [])).toEqual(["src"]);
  const next = createInitialWorkbenchState(store);
  const activate = vi.fn();
  next.root = "/other";
  tabs.restoreTabs(store, next, activate);
  expect(activate).not.toHaveBeenCalled();
  next.root = "/repo";
  tabs.restoreTabs(store, next, activate);
  expect(next.tabs).toEqual([{ path: "a.js", name: "a.js", kind: "pending", pinned: true }]);
  expect(activate).toHaveBeenCalledExactlyOnceWith("a.js");
});

it("caps saved tabs and folders and excludes page selection", () => {
  const { state, file } = fixture();
  const store = { set: vi.fn(), get: <T>(_key: string, fallback: T) => fallback };
  tabs.persistTabs(store, state);
  expect(store.set).not.toHaveBeenCalled();
  state.root = "/repo";
  state.tabs = Array.from({ length: 31 }, (_, i) => ({ ...file, path: String(i) }));
  state.expanded = new Set(Array.from({ length: 301 }, (_, i) => String(i)));
  state.active = "page:welcome";
  tabs.persistTabs(store, state);
  expect(store.set.mock.calls[0][1].tabs).toHaveLength(30);
  expect(store.set.mock.calls[0][1].active).toBe("");
  expect(store.set.mock.calls[1][1]).toHaveLength(300);
});

it("updates both overflow edges as a tab strip scrolls and shrinks", () => {
  const list = document.createElement("div"),
    more = document.createElement("button");
  Object.defineProperties(list, {
    scrollWidth: { value: 120 },
    clientWidth: { value: 100, configurable: true },
  });
  tabs.updateTabsOverflow(list, more);
  expect(list.className).toBe("is-clip-end");
  list.scrollLeft = 20;
  tabs.updateTabsOverflow(list, more);
  expect(list.className).toBe("is-clip-start");
  expect(more.hidden).toBe(false);
  Object.defineProperty(list, "clientWidth", { value: 119 });
  tabs.updateTabsOverflow(list, more);
  expect(list.className).toBe("");
  expect(more.hidden).toBe(true);
});
