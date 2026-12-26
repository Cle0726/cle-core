import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { install } from "../../boot/562-workbench-shell.ts";
import { mountWorkbenchStatus as mountBundledStatus } from "./status-bar-boot.ts";
const hostSource = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "workbench-host.js"),
  "utf8",
);

type Api = {
  show(): Promise<boolean>;
  flushContext(key?: string | null): Promise<void>;
  state: { visible: boolean; key: string; root: string; active: string; tabs: { path: string }[] };
  open(path: string): Promise<void>;
  diff(path: string): Promise<void>;
  openPage(
    id: string,
    title: string,
    icon: string,
    render: (el: HTMLElement) => void,
  ): Promise<void>;
  refreshPage(id: string): void;
  openView(view: string): void;
  togglePanel(id: string, force: boolean): void;
  rel(path: string): string;
  editor: unknown;
  renderStatus(): void;
  statusFlash(text: string): void;
  codeModule(): Promise<Api>;
  runActive?: () => void;
  tabActions: Map<string, unknown>;
};
const host = window as unknown as Record<string, unknown>;
const owner = () => host["__pinkieWorkbench"] as Api;
let dispose: ReturnType<typeof install>;
let calls: string[];
const scroll = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollIntoView");
beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
    configurable: true,
    value: vi.fn(),
  });
  localStorage.clear();
  document.documentElement.dataset.laolaoMode = "project";
  document.body.innerHTML =
    '<main class="content content--chat"><div class="chat-workspace-rail"></div></main>';
  history.replaceState(null, "", "/chat?session=agent:project:fixture");
  vi.stubGlobal("CSS", {
    escape: (text: string) => text.replace(/[^a-zA-Z0-9_-]/g, (chr) => "\\" + chr),
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({ json: async () => ({}) })),
  );
  calls = [];
  host["__laolaoSidebar"] = {
    async gwRequest(method: string) {
      calls.push(method);
      if (method === "pinkie.fs.status") {
        return { root: "/synthetic", agentId: "project", name: "Synthetic" };
      }
      if (method === "pinkie.fs.list") {
        return { entries: [] };
      }
      if (method === "pinkie.fs.find") {
        return { files: [] };
      }
      if (method === "pinkie.fs.git") {
        return { repo: false, changes: [] };
      }
      if (method === "pinkie.fs.read") {
        return { kind: "binary" };
      }
      if (method === "pinkie.ext.list") {
        return { items: [] };
      }
      return {};
    },
  };
});
afterEach(() => {
  dispose?.();
  dispose = undefined;
  delete host["__laolaoSidebar"];
  delete host["__pinkieWorkbench"];
  delete document.documentElement.dataset.laolaoMode;
  history.replaceState(null, "", "/");
  vi.unstubAllGlobals();
  if (scroll) {
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", scroll);
  } else {
    Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
  }
  document.body.replaceChildren();
});

describe("boot 562 native workbench mount", () => {
  it("yields to an already mounted legacy host without adding a shell or listeners", () => {
    const existing = Object.freeze({ state: {}, open: vi.fn() });
    host["__pinkieWorkbench"] = existing;
    expect(install()).toBeUndefined();
    expect(owner()).toBe(existing);
    expect(document.querySelector(".pk-wb")).toBeNull();
    expect(calls).toEqual([]);
  });
  it("publishes exactly one application, starts closed, and leaves Monaco unloaded", () => {
    dispose = install();
    expect(install()).toBeUndefined();
    expect(document.querySelectorAll('.pk-wb[role="application"]')).toHaveLength(1);
    expect(document.querySelector<HTMLElement>(".pk-wb")?.hidden).toBe(true);
    expect(owner().editor).toBeNull();
    expect(owner().tabActions).toBeInstanceOf(Map);
    expect(document.querySelector('script[src*="monaco"]')).toBeNull();
    expect(calls).toEqual([]);
  });
  it("resolves the automatic context session in the function body, not a bundled default parameter", () => {
    // The production minifier previously rebound the default sessionKey()
    // to the unrelated Metre helper (which requires a Window and returns
    // an empty key on error). Keep that resolver out of the parameter scope.
    const keyParameter = /function publishContext\([^,]+,\s*([^,]+),/.exec(hostSource)?.[1];
    expect(keyParameter?.trim()).toMatch(/^[$\w]+$/);
  });

  it("keeps cold boot read-only, publishes active context and clears it on session switches and hide", async () => {
    const a = "agent:project:fixture";
    const b = "agent:project:other";
    const receipts: Record<string, unknown>[] = [];
    host["__laolaoSidebar"] = {
      async gwRequest(method: string, params: Record<string, unknown> = {}) {
        if (method === "pinkie.workbench.context") {
          receipts.push(structuredClone(params));
          return { ok: true };
        }
        if (method === "pinkie.fs.status") {
          return {
            root: params.sessionKey === a ? "/synthetic-a" : "/synthetic-b",
            agentId: "project",
            name: "Synthetic",
          };
        }
        if (method === "pinkie.fs.list") {
          return { entries: [] };
        }
        if (method === "pinkie.fs.find") {
          return { files: [] };
        }
        if (method === "pinkie.fs.git") {
          return { repo: false, changes: [] };
        }
        if (method === "pinkie.fs.read") {
          return { kind: "binary" };
        }
        if (method === "pinkie.ext.list") {
          return { items: [] };
        }
        return {};
      },
    };
    const automatic = (key: string) =>
      receipts.filter((receipt) => receipt.sessionKey === key && receipt.forMessage === false);
    const waitForReceipt = (assertReceipt: () => void) =>
      vi.waitFor(assertReceipt, { timeout: 3000 });
    dispose = install();
    // Wait beyond the automatic 180ms debounce: a bench that has never
    // opened must not write even an inactive context to the gateway.
    await new Promise((resolve) => {
      setTimeout(resolve, 260);
    });
    expect(receipts).toEqual([]);
    expect(await owner().show()).toBe(true);
    await waitForReceipt(() => {
      expect(automatic(a)).toHaveLength(1);
      expect(automatic(a)[0]).toMatchObject({
        active: true,
        root: "/synthetic-a",
        activeFile: null,
      });
    });
    await owner().open("a.bin");
    await waitForReceipt(() => {
      expect(automatic(a)).toHaveLength(2);
      expect(automatic(a)[1]).toMatchObject({
        active: true,
        root: "/synthetic-a",
        activeFile: { path: "a.bin" },
      });
    });
    history.replaceState(null, "", "/chat?session=" + encodeURIComponent(b));
    window.dispatchEvent(new CustomEvent("pinkie:session-selected", { detail: { sessionKey: b } }));
    await waitForReceipt(() => {
      expect(automatic(a)).toHaveLength(3);
      expect(automatic(a)[2]).toEqual({
        sessionKey: a,
        clientId: automatic(a)[0].clientId,
        forMessage: false,
        active: false,
      });
      expect(automatic(b).at(-1)).toMatchObject({
        active: true,
        root: "/synthetic-b",
        activeFile: null,
      });
    });
    await owner().open("b.bin");
    await waitForReceipt(() =>
      expect(automatic(b).at(-1)).toMatchObject({
        active: true,
        root: "/synthetic-b",
        activeFile: { path: "b.bin" },
      }),
    );
    expect(automatic(a)).toHaveLength(3);
    expect(automatic(b)).toHaveLength(2);
    expect(JSON.stringify(automatic(a))).not.toContain("synthetic-b");
    expect(JSON.stringify(automatic(b))).not.toContain("synthetic-a");
    expect(JSON.stringify(automatic(b))).not.toContain("a.bin");
    expect(receipts.every((receipt) => receipt.clientId === receipts[0].clientId)).toBe(true);
    const beforeExplicit = receipts.length;
    await owner().flushContext("");
    await owner().flushContext(null);
    await owner().flushContext("invalid");
    expect(receipts).toHaveLength(beforeExplicit);
    await owner().flushContext(undefined);
    expect(receipts.at(-1)).toMatchObject({
      sessionKey: b,
      forMessage: true,
      active: true,
      root: "/synthetic-b",
      activeFile: { path: "b.bin" },
    });
    // A visible owner must still clear its previous active server context
    // when the route/mode hides it, without sending a foreign-session write.
    document.documentElement.dataset.laolaoMode = "chat";
    window.dispatchEvent(new Event("laolao:modechange"));
    await waitForReceipt(() => {
      expect(owner().state.visible).toBe(false);
      expect(automatic(b)).toHaveLength(3);
      expect(automatic(b).at(-1)).toMatchObject({
        sessionKey: b,
        active: false,
        root: "",
        activeFile: null,
      });
    });
    expect(automatic(a)).toHaveLength(3);
  });

  it("opens a synthetic project via the actual opener and uses the original file/page entry points", async () => {
    dispose = install();
    document.querySelector<HTMLButtonElement>(".pk-wb-reopen")!.click();
    await vi.waitFor(() => expect(owner().state.root).toBe("/synthetic"));
    expect(owner().state.visible).toBe(true);
    expect(owner().rel("/synthetic/a.bin")).toBe("a.bin");
    await owner().open("a.bin");
    expect(calls).toContain("pinkie.fs.read");
    expect(owner().state.active).toBe("a.bin");
    expect(document.querySelector(".pk-wb-preview")?.textContent).toContain("二进制");
    const paint = vi.fn((el: HTMLElement) => {
      el.textContent = "example";
    });
    await owner().openPage("sample", "Synthetic", "files", paint);
    expect(owner().state.active).toBe("page:sample");
    expect(document.querySelector(".pk-wb-preview")?.textContent).toBe("example");
    owner().refreshPage("sample");
    expect(paint).toHaveBeenCalledTimes(2);
  });
  it("retries false and rejected native code starts without replacing Monaco or losing later commands", async () => {
    const editor = {
      addCommand: vi.fn(),
      addAction: vi.fn(),
      onDidChangeCursorSelection: vi.fn(),
      onDidChangeModel: vi.fn(),
      setModel: vi.fn(),
      dispose: vi.fn(),
    };
    const create = vi.fn(() => editor);
    vi.stubGlobal("monaco", {
      editor: {
        create,
        defineTheme: vi.fn(),
        setTheme: vi.fn(),
        onDidChangeMarkers: () => ({ dispose: vi.fn() }),
      },
      KeyMod: { CtrlCmd: 1 },
      KeyCode: { KeyS: 2, KeyL: 3 },
    });
    const runActive = vi.fn();
    const loadCode = vi
      .fn()
      .mockResolvedValueOnce(false)
      .mockRejectedValueOnce(new Error("synthetic import failure"))
      .mockImplementationOnce(async () => {
        owner().runActive = runActive;
        return true;
      });
    vi.stubGlobal("__pinkieStartWorkbenchCode", loadCode);
    dispose = install();
    const api = owner();
    expect(loadCode).not.toHaveBeenCalled();
    await expect(api.codeModule()).resolves.toBe(api);
    expect(loadCode).toHaveBeenCalledTimes(2);
    expect(document.querySelector(".pk-wb-toasts")?.textContent).toContain(
      "代码功能加载失败，请重试",
    );
    expect(api.runActive).toBeUndefined();
    const [a, b] = await Promise.all([api.codeModule(), api.codeModule()]);
    expect(a).toBe(api);
    expect(b).toBe(api);
    expect(loadCode).toHaveBeenCalledTimes(3);
    expect(create).toHaveBeenCalledTimes(1);
    a.runActive?.();
    expect(runActive).toHaveBeenCalledOnce();
    await expect(api.codeModule()).resolves.toBe(api);
    expect(loadCode).toHaveBeenCalledTimes(3);
  });

  it.each(["missing", "declined", "rejected"])(
    "mounts bundled LSP, AI and Run when the public code loader is %s",
    async (reason) => {
      const register = vi.fn(() => ({ dispose: vi.fn() }));
      const editor = {
        addCommand: vi.fn(),
        addAction: register,
        onDidChangeCursorSelection: register,
        onDidChangeModel: register,
        updateOptions: vi.fn(),
        setModel: vi.fn(),
        dispose: vi.fn(),
      };
      const create = vi.fn(() => editor);
      vi.stubGlobal("monaco", {
        languages: new Proxy(
          { CompletionItemKind: {} },
          {
            get: (object, key) => Reflect.get(object, key) ?? register,
          },
        ),
        MarkerSeverity: {},
        editor: {
          create,
          defineTheme: vi.fn(),
          setTheme: vi.fn(),
          onDidChangeMarkers: register,
          registerEditorOpener: register,
        },
        KeyMod: { CtrlCmd: 1 },
        KeyCode: { KeyS: 2, KeyL: 3 },
      });
      const start = vi.fn(async () => {
        if (reason === "rejected") {
          throw new Error("chunk unavailable");
        }
        return false;
      });
      vi.stubGlobal("__pinkieStartWorkbenchCode", reason === "missing" ? undefined : start);
      dispose = install();
      const api = owner() as Api & { extraStatus: Map<string, unknown> };
      const [first, second] = await Promise.all([api.codeModule(), api.codeModule()]);
      expect(first).toBe(api);
      expect(second).toBe(api);
      expect(host["__pinkieWorkbenchCode"]).toBe(true);
      expect([...api.extraStatus.keys()]).toEqual(["lsp", "ai"]);
      expect(api.tabActions.has("run")).toBe(true);
      expect(typeof api.runActive).toBe("function");
      expect(document.querySelector(".pk-wb-toasts")?.textContent).not.toContain(
        "代码功能加载失败，请重试",
      );
      expect(create).toHaveBeenCalledTimes(1);
      expect(start).toHaveBeenCalledTimes(reason === "missing" ? 0 : 1);
      await api.codeModule();
      expect(start).toHaveBeenCalledTimes(reason === "missing" ? 0 : 1);
      dispose!();
      dispose = undefined;
      expect(host["__pinkieWorkbenchCode"]).toBeUndefined();
      expect(api.extraStatus.size).toBe(0);
      expect(api.tabActions.has("run")).toBe(false);
    },
  );

  it("lets a registered file owner reject without creating or activating a tab", async () => {
    const denied = new Error("owner rejected read");
    const openFile = vi.fn().mockRejectedValue(denied);
    const lifecycle: { openFile?: typeof openFile } = { openFile };
    vi.stubGlobal("Pinkie", { workbench: { tabLifecycle: lifecycle } });
    dispose = install();
    const api = owner();
    await api.show();
    const previousTabs = [...api.state.tabs];
    await expect(api.open("denied.bin")).rejects.toBe(denied);
    expect(openFile).toHaveBeenCalledExactlyOnceWith(
      { state: api.state, activate: expect.any(Function), disposeTab: expect.any(Function) },
      "denied.bin",
      {},
    );
    expect(api.state.tabs).toEqual(previousTabs);
    expect(api.state.active).not.toBe("denied.bin");
    expect(calls).not.toContain("pinkie.fs.read");
    delete lifecycle.openFile;
    await api.open("allowed.bin");
    expect(api.state.active).toBe("allowed.bin");
    expect(calls.filter((method) => method === "pinkie.fs.read")).toHaveLength(1);
  });

  it("adopts late tab lifecycle methods with live shell handles and per-method fallback", async () => {
    const lifecycle: Record<string, unknown> = {};
    vi.stubGlobal("Pinkie", { workbench: { tabLifecycle: lifecycle } });
    dispose = install();
    const api = owner();
    await api.show();
    await api.open("allowed.bin");
    const tab = document.querySelector<HTMLElement>(".pk-wb-tab")!;
    const tabsList = document.querySelector<HTMLElement>(".pk-wb-tabs__list")!;
    const tabsMore = document.querySelector<HTMLElement>(".pk-wb-tabs__more")!;
    const initial = [...api.state.tabs];
    const pinTab = vi.fn(() => true);
    const closeTab = vi.fn();
    const openDiffTab = vi.fn();
    const closeAllTabs = vi.fn();
    const persistTabs = vi.fn();
    const restoreTabs = vi.fn();
    const updateTabsOverflow = vi.fn();
    Object.assign(lifecycle, {
      pinTab,
      closeTab,
      openDiffTab,
      closeAllTabs,
      persistTabs,
      restoreTabs,
      updateTabsOverflow,
    });

    tab.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    expect(pinTab).toHaveBeenCalledExactlyOnceWith(api.state, "allowed.bin");
    expect(api.state.tabs).toEqual(initial);
    document.querySelector<HTMLButtonElement>(".pk-wb-tab__close")!.click();
    expect(closeTab).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        state: api.state,
        editor: api.editor,
        activate: expect.any(Function),
      }),
      "allowed.bin",
      undefined,
    );
    expect(api.state.tabs).toEqual(initial);
    window.dispatchEvent(new Event("beforeunload"));
    expect(persistTabs).toHaveBeenCalledWith(expect.any(Object), api.state);
    updateTabsOverflow.mockClear();
    tabsList.dispatchEvent(new Event("scroll"));
    expect(updateTabsOverflow).toHaveBeenCalledExactlyOnceWith(tabsList, tabsMore);
    const createModel = vi.fn((text) => ({ text }));
    vi.stubGlobal("monaco", {
      editor: { createModel, getModelMarkers: () => [] },
      languages: { getLanguages: () => [] },
    });
    Object.assign(api.state, { git: { repo: true, changes: [] } });
    await api.diff("allowed.bin");
    expect(openDiffTab).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        state: api.state,
        activate: expect.any(Function),
        disposeTab: expect.any(Function),
      }),
      expect.objectContaining({
        id: "diff:allowed.bin",
        source: "allowed.bin",
        modifiedOwned: true,
      }),
    );
    expect(api.state.tabs).toEqual(initial);
    const originalGateway = host["__laolaoSidebar"] as {
      gwRequest(method: string): Promise<unknown>;
    };
    originalGateway.gwRequest = new Proxy(originalGateway.gwRequest, {
      apply(target, receiver, args: [string]) {
        return args[0] === "pinkie.fs.status"
          ? Promise.resolve({ root: "/next", agentId: "project", name: "Next" })
          : Reflect.apply(target, receiver, args);
      },
    });
    // A new project root exercises the close-all and restore entry points;
    // the external owner, not the host fallback, controls its current tabs.
    window.dispatchEvent(
      new CustomEvent("pinkie:project-scope-changed", { detail: { key: api.state.key } }),
    );
    await vi.waitFor(() => expect(restoreTabs).toHaveBeenCalledTimes(1));
    expect(closeAllTabs).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ state: api.state, editor: api.editor, diffEditor: null }),
      true,
    );
    expect(restoreTabs).toHaveBeenCalledWith(expect.any(Object), api.state, expect.any(Function));
    expect(api.state.tabs).toEqual(initial);

    delete lifecycle.closeTab;
    document.querySelector<HTMLButtonElement>(".pk-wb-tab__close")!.click();
    expect(api.state.tabs).toHaveLength(0);
    expect(closeTab).toHaveBeenCalledTimes(1);
  });

  it("mounts a registered status owner once and reuses its handle", async () => {
    const bar = {
      render: vi.fn(),
      fit: vi.fn(),
      scheduleRender: vi.fn(),
      flash: vi.fn(),
      dispose: vi.fn(),
    };
    const mountWorkbenchStatus = vi.fn(() => bar);
    const pinkie = { mountWorkbenchStatus };
    vi.stubGlobal("Pinkie", pinkie);
    dispose = install();
    const api = owner();
    await api.show();
    await api.open("status.bin");
    expect(mountWorkbenchStatus).toHaveBeenCalledExactlyOnceWith(
      document.querySelector(".pk-wb-status"),
      expect.objectContaining({ getState: expect.any(Function), actions: expect.any(Object) }),
    );
    expect(mountWorkbenchStatus.mock.contexts[0]).toBe(pinkie);
    expect(bar.render).toHaveBeenCalled();
    dispose!();
    dispose = undefined;
    expect(bar.dispose).toHaveBeenCalledOnce();
  });

  it("adopts a late distinct public status owner after rendering the native fallback", () => {
    const pinkie = {} as { mountWorkbenchStatus?: ReturnType<typeof vi.fn> };
    vi.stubGlobal("Pinkie", pinkie);
    dispose = install();
    const api = owner();
    api.renderStatus();
    const root = document.querySelector<HTMLElement>(".pk-wb-status")!;
    expect(root.children).toHaveLength(2);
    api.statusFlash("fallback");
    const flash = root.querySelector(".pk-wb-status__flash");
    expect(flash?.textContent).toBe("fallback");
    const bar = {
      render: vi.fn(),
      fit: vi.fn(),
      scheduleRender: vi.fn(),
      flash: vi.fn(),
      dispose: vi.fn(),
    };
    pinkie.mountWorkbenchStatus = vi.fn(() => bar);
    api.renderStatus();
    api.statusFlash("已保存");
    api.renderStatus();
    expect(pinkie.mountWorkbenchStatus).toHaveBeenCalledExactlyOnceWith(
      root,
      expect.objectContaining({
        getState: expect.any(Function),
        extraStatusItems: expect.any(Function),
      }),
    );
    expect(pinkie.mountWorkbenchStatus.mock.contexts[0]).toBe(pinkie);
    expect(bar.render).toHaveBeenCalledTimes(2);
    expect(bar.flash).toHaveBeenCalledExactlyOnceWith("已保存");
    dispose!();
    dispose = undefined;
    expect(bar.dispose).toHaveBeenCalledOnce();
  });

  it("does not remount when the public slot publishes the same bundled status factory", () => {
    const pinkie = {} as { mountWorkbenchStatus?: typeof mountBundledStatus };
    vi.stubGlobal("Pinkie", pinkie);
    dispose = install();
    const api = owner();
    api.renderStatus();
    api.statusFlash("保留");
    pinkie.mountWorkbenchStatus = mountBundledStatus;
    api.renderStatus();
    expect(document.querySelector(".pk-wb-status__flash")?.textContent).toBe("保留");
  });

  it("uses the current registered search owner, falling back only without a renderer", async () => {
    const render = vi.fn((context: { sideBody: HTMLElement }) => {
      context.sideBody.textContent = "host-owned search";
    });
    const workbench = { search: { render } as { render?: typeof render } };
    vi.stubGlobal("Pinkie", { workbench });
    dispose = install();
    const api = owner();
    await api.show();
    api.openView("search");
    expect(render).toHaveBeenCalledOnce();
    expect(render.mock.contexts[0]).toBe(workbench.search);
    expect(render.mock.calls[0][0]).toMatchObject({
      state: api.state,
      openFile: expect.any(Function),
      generation: expect.any(Function),
    });
    expect(document.querySelector(".pk-wb-side__body")?.textContent).toBe("host-owned search");
    expect(document.querySelector(".pk-wb-search__query")).toBeNull();
    workbench.search = {};
    api.openView("search");
    expect(render).toHaveBeenCalledOnce();
    expect(document.querySelector(".pk-wb-search__query")).not.toBeNull();
  });

  it("does not repaint terminal or tab actions when the lazy file icon map arrives", async () => {
    let finish!: (value: object) => void;
    const map = new Promise<object>((resolve) => {
      finish = resolve;
    });
    const json = vi.fn(() => map);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ json })),
    );
    dispose = install();
    const api = owner();
    await api.show();
    await api.open("a.bin");
    const tabIcon = () => document.querySelector<HTMLImageElement>(".pk-wb-tab .pk-wb-ficon");
    expect(tabIcon()?.src).toMatch(/file\.svg$/);
    api.togglePanel("terminal", true);
    const terminal = document.querySelector('button[title^="终端"]')!;
    const paintAction = vi.fn(() => document.createElement("button"));
    api.tabActions.set("custom", paintAction);
    expect(terminal.classList.contains("is-on")).toBe(false);
    finish({
      fileNames: { "a.bin": "binary" },
      fileExtensions: {},
      folderNames: {},
      folderNamesExpanded: {},
    });
    await vi.waitFor(() => expect(tabIcon()?.src).toMatch(/binary\.svg$/));
    expect(paintAction).not.toHaveBeenCalled();
    expect(terminal.classList.contains("is-on")).toBe(false);
  });

  it("settles an in-flight show and discards its late session result after disposal", async () => {
    let resolveStatus!: (value: object) => void;
    host["__laolaoSidebar"] = {
      gwRequest: () =>
        new Promise((resolve) => {
          resolveStatus = resolve;
        }),
    };
    dispose = install();
    const previous = owner();
    const showing = previous.show();
    dispose!();
    resolveStatus({ root: "/late", agentId: "project" });
    await expect(showing).resolves.toBe(false);
    expect(previous.state.root).toBe("");
    expect(document.querySelector(".pk-wb")).toBeNull();
  });
  it("disposes resources and permits a clean native reinstall without overwriting a replacement owner", () => {
    dispose = install();
    const first = owner();
    dispose!();
    expect(host["__pinkieWorkbench"]).toBeUndefined();
    expect(document.querySelector(".pk-wb, .pk-wb-reopen, .pk-workspace-header")).toBeNull();
    window.dispatchEvent(new Event("resize"));
    expect(document.querySelector(".pk-wb")).toBeNull();
    dispose = install();
    expect(owner()).not.toBe(first);
    const replacement = Object.freeze({ legacy: true });
    host["__pinkieWorkbench"] = replacement;
    dispose!();
    expect(host["__pinkieWorkbench"]).toBe(replacement);
  });
});
