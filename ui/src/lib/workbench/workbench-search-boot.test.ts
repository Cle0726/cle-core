/* @vitest-environment jsdom */
import { afterEach, expect, it, vi } from "vitest";
import { createDeferred } from "../../../../src/test-utils/deferred.js";
import { installWorkbenchSearch, renderProjectSearch } from "./workbench-search-boot.ts";
import type {
  SearchState,
  SearchSuccessResult,
  ToastAction,
  TabState,
} from "./workbench-search.ts";
import { installWorkbenchTerm } from "./workbench-term-boot.ts";

const hits: SearchSuccessResult = {
  total: 1,
  results: [
    {
      path: "src/app.ts",
      matches: [{ line: 4, column: 7, length: 5, preview: "const hello = 42;" }],
    },
  ],
};
function fixture() {
  vi.useFakeTimers();
  const sideBody = document.createElement("aside");
  const search: SearchState = {
    query: "",
    replace: "",
    include: "",
    exclude: "",
    regex: false,
    wholeWord: false,
    caseSensitive: false,
    showReplace: true,
    showFilters: true,
    busy: false,
    results: null,
  };
  const state = { root: "project", key: "agent:project:a", tabs: [] as TabState[], search };
  let generation = 1;
  const rpc = vi.fn(
    async (method: string, _params?: unknown, _timeout?: number): Promise<unknown> => {
      if (method === "pinkie.fs.search") {
        return hits;
      }
      if (method === "pinkie.fs.replaceAll") {
        return { changedFiles: 1, replacements: 1, trashIds: ["t1", "t2"] };
      }
      return {};
    },
  );
  const toast = vi.fn((_msg: string, _action?: ToastAction) => {});
  const el = (tag: string, className = "", text = "") =>
    Object.assign(document.createElement(tag), { className, textContent: text });
  const openFile = vi.fn(),
    reloadTab = vi.fn(async () => {}),
    refreshGit = vi.fn();
  function draw() {
    sideBody.replaceChildren();
    renderProjectSearch({
      state,
      sideBody,
      generation: () => generation,
      el,
      icon: () => el("i"),
      fileIcon: () => el("i"),
      button: (icon, title, onClick, cls) => {
        const b = el("button", cls);
        b.title = title;
        b.dataset.icon = icon;
        b.addEventListener("click", onClick);
        return b;
      },
      basename: (path) => path.split("/").pop()!,
      dirname: () => "src",
      rpc: rpc as Parameters<typeof renderProjectSearch>[0]["rpc"],
      toast,
      openFile,
      findTab: (path) => state.tabs.find((t) => t.path === path),
      reloadTab,
      refreshGit,
      rerenderSide: draw,
    });
  }
  draw();
  const get = (selector: string) => sideBody.querySelector<HTMLElement>(selector)!;
  const input = (selector: string, value: string) => {
    const field = get(selector) as HTMLInputElement;
    field.value = value;
    field.dispatchEvent(new Event("input"));
    return field;
  };
  const query = (text: string) => input(".pk-wb-search__query", text);
  const click = (name: string) => get('[data-icon="' + name + '"]').click();
  return {
    state,
    search,
    rpc,
    toast,
    get,
    input,
    query,
    click,
    openFile,
    reloadTab,
    refreshGit,
    draw,
    change: () => {
      generation++;
      draw();
    },
  };
}
afterEach(() => {
  vi.useRealTimers();
});
it("installs next to the terminal once and respects foreign or frozen slots", () => {
  const target = { Pinkie: { workbench: {} } };
  installWorkbenchTerm(target);
  expect(installWorkbenchSearch(target)).toBe(true);
  expect(installWorkbenchSearch(target)).toBe(false);
  expect(Object.keys(target.Pinkie.workbench)).toEqual(["term", "search"]);
  for (const workbench of [null, 2, Object.freeze({}), { search: "owned" }]) {
    expect(installWorkbenchSearch({ Pinkie: { workbench } })).toBe(false);
  }
});
it("debounces filters, lets Enter flush exactly once and opens the selected match", async () => {
  const h = fixture();
  h.input('[placeholder^="要包含"]', "src/**");
  h.input('[placeholder^="要排除"]', "**/vendor");
  const q = h.query("hello");
  await vi.advanceTimersByTimeAsync(379);
  expect(h.rpc).not.toHaveBeenCalled();
  q.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
  await vi.advanceTimersByTimeAsync(500);
  expect(h.rpc).toHaveBeenCalledTimes(1);
  expect(h.rpc).toHaveBeenCalledWith(
    "pinkie.fs.search",
    {
      query: "hello",
      include: "src/**",
      exclude: "**/vendor",
      regex: false,
      caseSensitive: false,
      wholeWord: false,
    },
    30000,
  );
  expect(h.get("mark").textContent).toBe("hello");
  h.get(".pk-wb-hits__file").click();
  expect(h.get(".pk-wb-hits").classList.contains("is-collapsed")).toBe(true);
  h.get(".pk-wb-hit").click();
  expect(h.openFile).toHaveBeenCalledWith("src/app.ts", {
    pinned: true,
    line: 4,
    column: 7,
    length: 5,
    focus: false,
  });
});
it("keeps a newer request busy when a stale request rejects and clears pending work", async () => {
  const h = fixture();
  const old = createDeferred<unknown>(),
    next = createDeferred<unknown>();
  h.rpc.mockReturnValueOnce(old.promise).mockReturnValueOnce(next.promise);
  h.query("one");
  await vi.advanceTimersByTimeAsync(380);
  h.click("regex");
  old.reject(new Error("old"));
  await vi.advanceTimersByTimeAsync(1);
  expect(h.search.busy).toBe(true);
  h.query("");
  next.resolve(hits);
  await vi.advanceTimersByTimeAsync(500);
  expect(h.search.results).toBeNull();
  expect(h.search.busy).toBe(false);
  expect(h.get(".pk-wb-progress")).toBeNull();
});
it("invalidates results while typing and prevents replacing previous hits", async () => {
  const h = fixture();
  h.query("hello");
  await vi.advanceTimersByTimeAsync(380);
  const old = h.get(".pk-wb-hit");
  h.input(".pk-wb-search__replace", "<tag>");
  expect(h.get("ins").textContent).toBe("<tag>");
  h.query("new");
  h.click("replace-all");
  old.click();
  expect(h.openFile).not.toHaveBeenCalled();
  expect(h.rpc).toHaveBeenCalledTimes(1);
  h.search.query = "";
  h.draw();
  await vi.advanceTimersByTimeAsync(500);
  expect(h.rpc).toHaveBeenCalledTimes(1);
});
it("uses current tabs after a rerender and protects dirty buffers during replace and undo", async () => {
  const h = fixture();
  h.query("hello");
  await vi.advanceTimersByTimeAsync(380);
  h.state.tabs = [{ path: "src/app.ts", name: "app.ts", dirty: true }];
  h.click("replace-all");
  expect(h.toast.mock.calls[0][0]).toContain("先保存");
  expect(h.rpc).toHaveBeenCalledTimes(1);
  h.state.tabs[0].dirty = false;
  h.input(".pk-wb-search__replace", "bye");
  h.click("replace-all");
  h.click("replace-all");
  await vi.advanceTimersByTimeAsync(1);
  expect(h.rpc.mock.calls.filter(([name]) => name === "pinkie.fs.replaceAll")).toEqual([
    [
      "pinkie.fs.replaceAll",
      {
        query: "hello",
        replacement: "bye",
        regex: false,
        caseSensitive: false,
        wholeWord: false,
        paths: ["src/app.ts"],
      },
      60000,
    ],
  ]);
  expect(h.reloadTab).toHaveBeenCalledTimes(1);
  const undo = h.toast.mock.calls[1][1]!;
  h.state.tabs[0].dirty = true;
  await undo.run();
  expect(h.rpc).not.toHaveBeenCalledWith("pinkie.fs.restore", expect.anything());
  h.state.tabs[0].dirty = false;
  await h.toast.mock.calls.at(-1)![1]!.run();
  expect(
    h.rpc.mock.calls.filter(([name]) => name === "pinkie.fs.restore").map((call) => call[1]),
  ).toEqual([{ trashId: "t1" }, { trashId: "t2" }]);
  expect(h.reloadTab).toHaveBeenLastCalledWith(h.state.tabs[0]);
});
it("does not write a stale response, reload or undo after returning to the same project", async () => {
  const h = fixture();
  h.query("hello");
  await vi.advanceTimersByTimeAsync(380);
  h.click("replace-all");
  await vi.advanceTimersByTimeAsync(1);
  const undo = h.toast.mock.calls[0][1]!;
  const late = createDeferred<unknown>();
  h.rpc.mockReturnValueOnce(late.promise);
  h.click("case-sensitive");
  h.change();
  late.resolve(hits);
  await vi.advanceTimersByTimeAsync(1);
  expect(h.search.results).toBeNull();
  expect(h.search.busy).toBe(false);
  await undo.run();
  expect(h.rpc).not.toHaveBeenCalledWith("pinkie.fs.restore", expect.anything());
});
it("does not replay already restored files after a partial undo failure", async () => {
  const h = fixture();
  h.query("hello");
  await vi.advanceTimersByTimeAsync(380);
  h.click("replace-all");
  await vi.advanceTimersByTimeAsync(1);
  const undo = h.toast.mock.calls[0][1]!;
  h.rpc.mockResolvedValueOnce({}).mockRejectedValueOnce(new Error("restore failed"));
  await undo.run();
  expect(h.toast.mock.calls.at(-1)?.[0]).toBe("restore failed");
  // The shell removes a toast before invoking its action. Only a new action is reachable.
  const retry = h.toast.mock.calls.at(-1)![1]!;
  expect(retry.label).toBe("重试撤销");
  await retry.run();
  await retry.run();
  expect(
    h.rpc.mock.calls.filter(([name]) => name === "pinkie.fs.restore").map((call) => call[1]),
  ).toEqual([{ trashId: "t1" }, { trashId: "t2" }, { trashId: "t2" }]);
});
it("stops reloading after a workspace switch during a replace", async () => {
  const h = fixture();
  h.query("hello");
  await vi.advanceTimersByTimeAsync(380);
  const late = createDeferred<unknown>();
  h.rpc.mockReturnValueOnce(late.promise);
  h.click("replace-all");
  h.state.root = "/other";
  h.change();
  late.resolve({ changedFiles: 1, replacements: 1 });
  await vi.advanceTimersByTimeAsync(1);
  expect(h.toast).not.toHaveBeenCalled();
  expect(h.refreshGit).not.toHaveBeenCalled();
  expect(h.reloadTab).not.toHaveBeenCalled();
});

it("offers undo only after tab reloads finish, and only when backups exist", async () => {
  const h = fixture();
  h.state.tabs = [{ path: "src/app.ts", name: "app.ts", dirty: false }];
  h.query("hello");
  await vi.advanceTimersByTimeAsync(380);
  const gate = createDeferred<void>();
  h.reloadTab.mockReturnValueOnce(gate.promise);
  h.click("replace-all");
  await vi.advanceTimersByTimeAsync(1);
  expect(h.toast).not.toHaveBeenCalled();
  gate.resolve();
  await vi.advanceTimersByTimeAsync(1);
  expect(h.toast.mock.calls[0][1]?.label).toBe("撤销");
  h.rpc.mockResolvedValueOnce({ changedFiles: 0, replacements: 0, trashIds: [] });
  h.click("replace-all");
  await vi.advanceTimersByTimeAsync(1);
  expect(h.toast.mock.calls[1][1]).toBeUndefined();
});
it("does not restore an older backup over a newer replacement", async () => {
  const h = fixture();
  h.query("hello");
  await vi.advanceTimersByTimeAsync(380);
  h.click("replace-all");
  await vi.advanceTimersByTimeAsync(1);
  const old = h.toast.mock.calls[0][1]!;
  h.click("replace-all");
  await vi.advanceTimersByTimeAsync(1);
  await old.run();
  expect(h.rpc).not.toHaveBeenCalledWith("pinkie.fs.restore", expect.anything());
});
it("stops between restores when a tab changes, and refuses to overwrite a new save", async () => {
  const h = fixture();
  const tab = { path: "src/app.ts", name: "app.ts", dirty: false, saved: 11 };
  h.state.tabs = [tab];
  h.query("hello");
  await vi.advanceTimersByTimeAsync(380);
  h.click("replace-all");
  await vi.advanceTimersByTimeAsync(1);
  const gate = createDeferred<unknown>();
  h.rpc.mockReturnValueOnce(gate.promise);
  const task = h.toast.mock.calls[0][1]!.run();
  tab.dirty = true;
  gate.resolve({});
  await task;
  const retry = h.toast.mock.calls.at(-1)![1]!;
  tab.dirty = false;
  tab.saved++;
  await retry.run();
  expect(h.rpc.mock.calls.filter(([m]) => m === "pinkie.fs.restore")).toHaveLength(1);
  expect(h.toast.mock.calls.at(-1)?.[0]).toContain("已更改");
});
it("ignores a consumed undo after presenting a retry and a retry after a session switch", async () => {
  const h = fixture();
  h.query("hello");
  await vi.advanceTimersByTimeAsync(380);
  h.click("replace-all");
  await vi.advanceTimersByTimeAsync(1);
  const first = h.toast.mock.calls[0][1]!;
  h.rpc.mockRejectedValueOnce(new Error("offline"));
  await first.run();
  const retry = h.toast.mock.calls.at(-1)![1]!;
  await first.run();
  h.change();
  await retry.run();
  expect(h.rpc.mock.calls.filter(([method]) => method === "pinkie.fs.restore")).toHaveLength(1);
});
it.each([false, true])(
  "does not overwrite a later save on a now-closed tab (was open: %s)",
  async (wasOpen) => {
    const h = fixture();
    const tab = { path: "src/app.ts", name: "app.ts", dirty: false, saved: 1 };
    h.state.tabs = wasOpen ? [tab] : [];
    h.query("hello");
    await vi.advanceTimersByTimeAsync(380);
    h.click("replace-all");
    await vi.advanceTimersByTimeAsync(1);

    const absolute = h.state.root + "/" + tab.path;
    const opened = { ...tab, path: wasOpen ? tab.path : absolute, saved: 2 };
    h.state.tabs = [opened];
    window.dispatchEvent(
      new CustomEvent("pinkie:wb-model", {
        detail: { type: "save", path: opened.path, absolute },
      }),
    );
    h.state.tabs = [];
    await h.toast.mock.calls[0][1]!.run();
    expect(h.rpc).not.toHaveBeenCalledWith("pinkie.fs.restore", expect.anything());
    expect(h.toast.mock.calls.at(-1)?.[0]).toContain("已更改");
  },
);

it.each([false, true])(
  "allows undo after opening a clean tab without editing (was open: %s)",
  async (wasOpen) => {
    const h = fixture();
    const tab = { path: "src/app.ts", name: "app.ts", dirty: false, saved: 1 };
    h.state.tabs = wasOpen ? [tab] : [];
    h.query("hello");
    await vi.advanceTimersByTimeAsync(380);
    h.click("replace-all");
    await vi.advanceTimersByTimeAsync(1);
    h.state.tabs = [{ ...tab }];
    for (const [type, absolute] of [
      ["open", h.state.root + "/" + tab.path],
      ["save", "another-project/" + tab.path],
    ]) {
      window.dispatchEvent(
        new CustomEvent("pinkie:wb-model", { detail: { type, path: tab.path, absolute } }),
      );
    }
    await h.toast.mock.calls[0][1]!.run();
    expect(h.rpc.mock.calls.filter(([method]) => method === "pinkie.fs.restore")).toHaveLength(2);
  },
);

it("remembers a save while the replacement request is in flight", async () => {
  const h = fixture();
  h.query("hello");
  await vi.advanceTimersByTimeAsync(380);
  const replacement = createDeferred<unknown>();
  h.rpc.mockReturnValueOnce(replacement.promise);
  h.click("replace-all");
  window.dispatchEvent(
    new CustomEvent("pinkie:wb-model", {
      detail: { type: "save", absolute: h.state.root + "/src/app.ts" },
    }),
  );
  replacement.resolve({ changedFiles: 1, replacements: 1, trashIds: ["t1"] });
  await vi.advanceTimersByTimeAsync(1);
  await h.toast.mock.calls[0][1]!.run();
  expect(h.rpc).not.toHaveBeenCalledWith("pinkie.fs.restore", expect.anything());
});

it("retires a dismissed or expired undo instead of retaining its save watcher", async () => {
  const h = fixture();
  h.query("hello");
  await vi.advanceTimersByTimeAsync(380);
  h.click("replace-all");
  await vi.advanceTimersByTimeAsync(1);
  const undo = h.toast.mock.calls[0][1]!;
  await vi.advanceTimersByTimeAsync(30_001);
  await undo.run();
  expect(h.rpc).not.toHaveBeenCalledWith("pinkie.fs.restore", expect.anything());
});

it("does not undo over a newer save after its tab closed", async () => {
  const h = fixture();
  const tab = { path: "src/app.ts", name: "app.ts", dirty: false, saved: 1 };
  h.state.tabs = [tab];
  h.query("hello");
  await vi.advanceTimersByTimeAsync(380);
  h.click("replace-all");
  await vi.advanceTimersByTimeAsync(1);
  tab.saved++;
  h.state.tabs = [];
  await h.toast.mock.calls[0][1]!.run();
  expect(h.rpc).not.toHaveBeenCalledWith("pinkie.fs.restore", expect.anything());
  expect(h.toast.mock.calls.at(-1)?.[0]).toContain("已更改");
});

it("ignores a detached hit even when a redraw reuses the same results", async () => {
  const h = fixture();
  h.query("hello");
  await vi.advanceTimersByTimeAsync(380);
  const old = h.get(".pk-wb-hit");
  h.draw();
  old.click();
  expect(h.openFile).not.toHaveBeenCalled();
  h.get(".pk-wb-hit").click();
  expect(h.openFile).toHaveBeenCalledOnce();
});

it("does not let a retired search panel replace files or mutate current filters", async () => {
  const h = fixture();
  const query = h.query("hello");
  await vi.advanceTimersByTimeAsync(380);
  const replace = h.get('[data-icon="replace-all"]');
  const regex = h.get('[data-icon="regex"]');
  const field = h.get(".pk-wb-search__replace") as HTMLInputElement;
  h.draw();
  replace.click();
  regex.click();
  field.value = "wrong";
  field.dispatchEvent(new Event("input"));
  query.value = "old";
  query.dispatchEvent(new Event("input"));
  query.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
  await vi.advanceTimersByTimeAsync(500);
  expect(h.rpc).toHaveBeenCalledTimes(1);
  expect(h.search).toMatchObject({ query: "hello", replace: "", regex: false });
});
