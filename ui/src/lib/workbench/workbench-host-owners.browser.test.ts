import { expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { install } from "../../boot/562-workbench-shell.ts";

it("keeps the external tab and status owners when showing the project workbench", async () => {
  const url = location.href;
  const html = document.documentElement;
  const priorMode = html.dataset.laolaoMode;
  const main = document.createElement("main");
  main.className = "content content--chat";
  main.innerHTML = '<div class="chat-workspace-rail"></div>';
  const denied = new Error("owner rejected read");
  const openFile = vi.fn().mockRejectedValue(denied);
  const statusText = "Registered owner status";
  const mountWorkbenchStatus = vi.fn((root: HTMLElement) => ({
    render() {
      root.textContent = statusText;
    },
    scheduleRender() {},
    flash() {},
    fit() {},
  }));
  const gwRequest = vi.fn(async (method: string) => {
    switch (method) {
      case "pinkie.fs.status":
        return { root: "/synthetic", agentId: "project", name: "Synthetic" };
      case "pinkie.fs.list":
        return { entries: [] };
      case "pinkie.fs.git":
        return { repo: false, changes: [] };
      case "pinkie.fs.find":
        return { files: [] };
      case "pinkie.ext.list":
        return { items: [] };
      default:
        return {};
    }
  });
  let dispose: ReturnType<typeof install>;
  try {
    await page.viewport(1280, 800);
    history.replaceState(null, "", "/chat?session=agent:project:owner-regression");
    html.dataset.laolaoMode = "project";
    document.body.append(main);
    vi.stubGlobal("Pinkie", { workbench: { tabLifecycle: { openFile } }, mountWorkbenchStatus });
    vi.stubGlobal("__laolaoSidebar", { gwRequest });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ json: async () => ({}) })),
    );
    dispose = install();
    document.querySelector<HTMLButtonElement>(".pk-wb-reopen")!.click();
    await vi.waitFor(() =>
      expect(document.querySelector(".pk-wb-status")?.textContent).toBe(statusText),
    );
    const api = (
      window as unknown as {
        __pinkieWorkbench: {
          open(path: string, options: { preview: boolean }): Promise<void>;
          state: { tabs: { path: string }[] };
        };
      }
    )["__pinkieWorkbench"];
    await expect(api.open("not-allowed.bin", { preview: true })).rejects.toBe(denied);
    expect(openFile).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ state: api.state }),
      "not-allowed.bin",
      { preview: true },
    );
    expect(api.state.tabs.some((tab) => tab.path === "not-allowed.bin")).toBe(false);
    expect(gwRequest.mock.calls.map(([method]) => method)).not.toContain("pinkie.fs.read");
    expect(mountWorkbenchStatus).toHaveBeenCalledOnce();
  } finally {
    dispose?.();
    vi.unstubAllGlobals();
    main.remove();
    history.replaceState(null, "", url);
    if (priorMode === undefined) {
      delete html.dataset.laolaoMode;
    } else {
      html.dataset.laolaoMode = priorMode;
    }
  }
});

it("adopts a late public status owner without remounting or leaving its fallback active", async () => {
  const url = location.href;
  const html = document.documentElement;
  const priorMode = html.dataset.laolaoMode;
  const main = document.createElement("main");
  main.className = "content content--chat";
  main.innerHTML = '<div class="chat-workspace-rail"></div>';
  const calls: string[] = [];
  const owner = {
    render: vi.fn(() => calls.push("render")),
    scheduleRender: vi.fn(),
    flash: vi.fn((message: string) => calls.push(message)),
    fit: vi.fn(),
    dispose: vi.fn(),
  };
  const mountWorkbenchStatus = vi.fn(() => {
    calls.push("mount");
    return owner;
  });
  const pinkie: { mountWorkbenchStatus?: typeof mountWorkbenchStatus } = {};
  let dispose: ReturnType<typeof install>;
  try {
    await page.viewport(1280, 800);
    history.replaceState(null, "", "/chat?session=agent:project:late-status-owner");
    html.dataset.laolaoMode = "project";
    document.body.append(main);
    vi.stubGlobal("Pinkie", pinkie);
    vi.stubGlobal("__laolaoSidebar", { gwRequest: vi.fn(async () => ({})) });
    dispose = install();
    const api = (
      window as unknown as {
        __pinkieWorkbench: {
          renderStatus(): void;
          statusFlash(message: string): void;
        };
      }
    )["__pinkieWorkbench"];
    api.renderStatus();
    expect(document.querySelector(".pk-wb-status")?.children).toHaveLength(2);
    api.statusFlash("fallback");
    pinkie.mountWorkbenchStatus = mountWorkbenchStatus;
    api.renderStatus();
    api.statusFlash("已保存");
    expect(calls).toEqual(["mount", "render", "已保存"]);
    api.renderStatus();
    expect(mountWorkbenchStatus).toHaveBeenCalledOnce();
    expect(owner.render).toHaveBeenCalledTimes(2);
    dispose!();
    dispose = undefined;
    expect(owner.dispose).toHaveBeenCalledOnce();
  } finally {
    dispose?.();
    vi.unstubAllGlobals();
    main.remove();
    history.replaceState(null, "", url);
    if (priorMode === undefined) {
      delete html.dataset.laolaoMode;
    } else {
      html.dataset.laolaoMode = priorMode;
    }
  }
});

it.each(["missing", "declined", "rejected"])(
  "keeps bundled editor actions when the optional code loader is %s",
  async (reason) => {
    const host = window as unknown as Record<string, unknown>;
    const url = location.href;
    const html = document.documentElement;
    const priorMode = html.dataset.laolaoMode;
    const main = document.createElement("main");
    main.className = "content content--chat";
    main.innerHTML = '<div class="chat-workspace-rail"></div>';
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
    const start = vi.fn(async () => {
      if (reason === "rejected") {
        throw new Error("code chunk unavailable");
      }
      return false;
    });
    let dispose: ReturnType<typeof install>;
    try {
      await page.viewport(1280, 800);
      history.replaceState(null, "", "/chat?session=agent:project:code-fallback");
      html.dataset.laolaoMode = "project";
      document.body.append(main);
      vi.stubGlobal("__laolaoSidebar", { gwRequest: vi.fn(async () => ({})) });
      vi.stubGlobal("__pinkieStartWorkbenchCode", reason === "missing" ? undefined : start);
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
      dispose = install();
      const api = host["__pinkieWorkbench"] as {
        codeModule(): Promise<unknown>;
        extraStatus: Map<string, unknown>;
        tabActions: Map<string, unknown>;
        runActive?: () => void;
      };
      expect(host["__pinkieWorkbenchCode"]).toBeUndefined();
      expect(await api.codeModule()).toBe(api);
      expect(host["__pinkieWorkbenchCode"]).toBe(true);
      expect([...api.extraStatus.keys()]).toEqual(["lsp", "ai"]);
      expect(api.tabActions.has("run")).toBe(true);
      expect(typeof api.runActive).toBe("function");
      expect(document.querySelector(".pk-wb-toasts")?.textContent).not.toContain(
        "代码功能加载失败，请重试",
      );
      expect(create).toHaveBeenCalledOnce();
      await api.codeModule();
      expect(start).toHaveBeenCalledTimes(reason === "missing" ? 0 : 1);
      dispose!();
      dispose = undefined;
      expect(host["__pinkieWorkbenchCode"]).toBeUndefined();
      expect(api.extraStatus.size).toBe(0);
      expect(api.tabActions.has("run")).toBe(false);
    } finally {
      dispose?.();
      vi.unstubAllGlobals();
      main.remove();
      history.replaceState(null, "", url);
      if (priorMode === undefined) {
        delete html.dataset.laolaoMode;
      } else {
        html.dataset.laolaoMode = priorMode;
      }
    }
  },
);

it("delegates late tab-strip actions to a partial public owner without replay", async () => {
  const url = location.href;
  const html = document.documentElement;
  const priorMode = html.dataset.laolaoMode;
  const main = document.createElement("main");
  main.className = "content content--chat";
  main.innerHTML = '<div class="chat-workspace-rail"></div>';
  const lifecycle: Record<string, unknown> = {};
  let dispose: ReturnType<typeof install>;
  try {
    await page.viewport(1280, 800);
    history.replaceState(null, "", "/chat?session=agent:project:late-tab-owner");
    html.dataset.laolaoMode = "project";
    document.body.append(main);
    vi.stubGlobal("Pinkie", { workbench: { tabLifecycle: lifecycle } });
    vi.stubGlobal("__laolaoSidebar", {
      gwRequest: vi.fn(async (method: string) => {
        switch (method) {
          case "pinkie.fs.status":
            return { root: "/synthetic", agentId: "project", name: "Synthetic" };
          case "pinkie.fs.list":
            return { entries: [] };
          case "pinkie.fs.read":
            return { kind: "binary" };
          case "pinkie.fs.git":
            return { repo: false, changes: [] };
          case "pinkie.fs.find":
            return { files: [] };
          case "pinkie.ext.list":
            return { items: [] };
          default:
            return {};
        }
      }),
    });
    dispose = install();
    const api = (
      window as unknown as {
        __pinkieWorkbench: {
          show(): Promise<boolean>;
          open(path: string): Promise<void>;
          state: { tabs: { path: string }[] };
        };
      }
    )["__pinkieWorkbench"];
    await api.show();
    await api.open("a.bin");
    const tabs = [...api.state.tabs];
    const pinTab = vi.fn(() => true);
    const closeTab = vi.fn();
    const updateTabsOverflow = vi.fn();
    Object.assign(lifecycle, { pinTab, closeTab, updateTabsOverflow });
    document
      .querySelector<HTMLElement>(".pk-wb-tab")!
      .dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    expect(pinTab).toHaveBeenCalledExactlyOnceWith(api.state, "a.bin");
    document.querySelector<HTMLButtonElement>(".pk-wb-tab__close")!.click();
    expect(closeTab).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ state: api.state }),
      "a.bin",
      undefined,
    );
    expect(api.state.tabs).toEqual(tabs);
    const strip = document.querySelector<HTMLElement>(".pk-wb-tabs__list")!;
    const more = document.querySelector<HTMLElement>(".pk-wb-tabs__more")!;
    updateTabsOverflow.mockClear();
    strip.dispatchEvent(new Event("scroll"));
    expect(updateTabsOverflow).toHaveBeenCalledExactlyOnceWith(strip, more);
    delete lifecycle.closeTab;
    document.querySelector<HTMLButtonElement>(".pk-wb-tab__close")!.click();
    expect(api.state.tabs).toHaveLength(0);
    expect(closeTab).toHaveBeenCalledTimes(1);
  } finally {
    dispose?.();
    vi.unstubAllGlobals();
    main.remove();
    history.replaceState(null, "", url);
    if (priorMode === undefined) {
      delete html.dataset.laolaoMode;
    } else {
      html.dataset.laolaoMode = priorMode;
    }
  }
});
