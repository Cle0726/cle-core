import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  relativePath,
  insertIntoComposer,
  askPinkie,
  showNotice,
  hideNotice,
  showBar,
  showMenu,
  hideMenu,
  createWorkbenchApi,
  type NoticeContext,
  type MenuContext,
  type MenuItem,
  type DomHelpers,
} from "./workbench-shell.ts";

function createDom(): DomHelpers {
  return {
    el: (tag, className, text) => {
      const node = document.createElement(tag);
      if (className) {
        node.className = className;
      }
      if (text) {
        node.textContent = text;
      }
      return node;
    },
    icon: (name) => {
      const i = document.createElement("i");
      i.setAttribute("data-icon", name);
      return i;
    },
    fileIcon: (label) => {
      const i = document.createElement("i");
      i.setAttribute("data-file-icon", label);
      return i;
    },
    button: (_iconName, label, onClick, className) => {
      const b = document.createElement("button");
      if (className) {
        b.className = className;
      }
      b.setAttribute("aria-label", label);
      b.addEventListener("click", onClick);
      return b;
    },
    keyLabel: (key) => key.toUpperCase(),
  };
}

describe("relativePath", () => {
  it.each([
    ["/work", "/work/foo.txt", "foo.txt"],
    ["/work/", "/work/foo.txt", "foo.txt"],
    ["/work", "/other/foo.txt", "/other/foo.txt"],
    ["/work", "./foo.txt", "foo.txt"],
    ["/work", "foo.txt", "foo.txt"],
  ])("relativePath(%s, %s) -> %s", (root, raw, expected) => {
    expect(relativePath(root, raw)).toBe(expected);
  });

  it("returns an empty string for undefined or empty input", () => {
    expect(relativePath("/work", undefined)).toBe("");
    expect(relativePath("/work", "")).toBe("");
  });
});

describe("showNotice / hideNotice / showBar", () => {
  function createNoticeCtx(): NoticeContext {
    return {
      dom: createDom(),
      noticeHost: document.createElement("div"),
      noticeBar: document.createElement("div"),
    };
  }

  it("renders a toast with the message and a close button", () => {
    const ctx = createNoticeCtx();
    showNotice(ctx, "hello");
    const toast = ctx.noticeHost.querySelector('[role="status"]');
    expect(toast?.textContent).toContain("hello");
    expect(ctx.noticeHost.querySelector('[aria-label="关闭"]')).toBeTruthy();
  });

  it("renders and wires an optional action button", () => {
    const ctx = createNoticeCtx();
    const run = vi.fn();
    showNotice(ctx, "save?", { label: "Save", run });
    const actionBtn = ctx.noticeHost.querySelector(".pk-wb-toast__act") as HTMLButtonElement;
    expect(actionBtn.textContent).toBe("Save");
    actionBtn.click();
    expect(run).toHaveBeenCalledOnce();
    expect(ctx.noticeHost.children.length).toBe(0);
  });

  it("removes a toast when its close button is clicked", () => {
    const ctx = createNoticeCtx();
    showNotice(ctx, "bye");
    expect(ctx.noticeHost.children.length).toBe(1);
    (ctx.noticeHost.querySelector('[aria-label="关闭"]') as HTMLButtonElement).click();
    expect(ctx.noticeHost.children.length).toBe(0);
  });

  it("caps concurrent toasts at 3, dropping the oldest", () => {
    const ctx = createNoticeCtx();
    showNotice(ctx, "m1");
    showNotice(ctx, "m2");
    showNotice(ctx, "m3");
    showNotice(ctx, "m4");
    expect(ctx.noticeHost.children.length).toBe(3);
    expect(ctx.noticeHost.textContent).not.toContain("m1");
    expect(ctx.noticeHost.textContent).toContain("m4");
  });

  it("auto-dismisses a toast after its timeout", () => {
    vi.useFakeTimers();
    try {
      const ctx = createNoticeCtx();
      showNotice(ctx, "timed");
      vi.advanceTimersByTime(3600);
      vi.advanceTimersByTime(260);
      expect(ctx.noticeHost.children.length).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("hideNotice hides the persistent notice bar", () => {
    const ctx = createNoticeCtx();
    ctx.noticeBar.hidden = false;
    hideNotice(ctx);
    expect(ctx.noticeBar.hidden).toBe(true);
  });

  it("showBar renders the message, action buttons, and a working close button", () => {
    const ctx = createNoticeCtx();
    const run = vi.fn();
    showBar(ctx, "careful", [{ label: "Retry", run }]);
    expect(ctx.noticeBar.hidden).toBe(false);
    expect(ctx.noticeBar.textContent).toContain("careful");
    const retryBtn = Array.from(ctx.noticeBar.querySelectorAll("button")).find(
      (b) => b.textContent === "Retry",
    ) as HTMLButtonElement;
    retryBtn.click();
    expect(run).toHaveBeenCalledOnce();
    (ctx.noticeBar.querySelector('[aria-label="关闭"]') as HTMLButtonElement).click();
    expect(ctx.noticeBar.hidden).toBe(true);
  });
});

describe("showMenu / hideMenu", () => {
  function createMenuCtx(): MenuContext {
    return {
      dom: createDom(),
      menuHost: document.createElement("div"),
      hideQuickCtx: { quickHost: document.createElement("div") },
    };
  }

  it("hideMenu hides the menu host", () => {
    const menuHost = document.createElement("div");
    menuHost.hidden = false;
    hideMenu({ menuHost });
    expect(menuHost.hidden).toBe(true);
  });

  it("renders separators, icons, labels, and key hints", () => {
    const ctx = createMenuCtx();
    const runOpen = vi.fn();
    const runClose = vi.fn();
    const items: MenuItem[] = [
      "-",
      { label: "Open", icon: "open", key: "mod+o", run: runOpen },
      { label: "Close", run: runClose },
    ];
    showMenu(ctx, items, 10, 10);
    expect(ctx.menuHost.querySelectorAll(".pk-wb-menu__sep").length).toBe(1);
    const buttons = ctx.menuHost.querySelectorAll('[role="menuitem"]');
    expect(buttons.length).toBe(2);
    expect(buttons[0].textContent).toContain("Open");
    expect(buttons[0].querySelector("kbd")?.textContent).toBe("MOD+O");
    expect(buttons[1].querySelector("kbd")).toBeNull();
    expect(ctx.menuHost.hidden).toBe(false);
    (buttons[0] as HTMLButtonElement).click();
    expect(ctx.menuHost.hidden).toBe(true);
    expect(runOpen).toHaveBeenCalledOnce();
    expect(runClose).not.toHaveBeenCalled();
  });

  it("clamps the menu position to stay inside the viewport", () => {
    const ctx = createMenuCtx();
    ctx.menuHost.getBoundingClientRect = () => ({ width: 120, height: 60 }) as DOMRect;
    vi.stubGlobal("innerWidth", 800);
    vi.stubGlobal("innerHeight", 600);
    try {
      showMenu(ctx, [{ label: "A", run: vi.fn() }], 1000, 1000);
      expect(ctx.menuHost.style.left).toBe("672px");
      expect(ctx.menuHost.style.top).toBe("532px");
      showMenu(ctx, [{ label: "A", run: vi.fn() }], 10, 10);
      expect(ctx.menuHost.style.left).toBe("10px");
      expect(ctx.menuHost.style.top).toBe("10px");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("insertIntoComposer / askPinkie", () => {
  function createComposerCtx(textarea: HTMLTextAreaElement | null) {
    return { getComposerTextarea: () => textarea, toast: vi.fn() };
  }

  it("toasts and bails out when the composer textarea is not mounted", () => {
    const ctx = createComposerCtx(null);
    insertIntoComposer(ctx, "hi");
    expect(ctx.toast).toHaveBeenCalledWith("找不到对话输入框");
  });

  it("appends text to an empty composer and fires an input event", () => {
    const textarea = document.createElement("textarea");
    const ctx = createComposerCtx(textarea);
    const onInput = vi.fn();
    textarea.addEventListener("input", onInput);
    insertIntoComposer(ctx, "hello");
    expect(textarea.value).toBe("hello");
    expect(onInput).toHaveBeenCalledOnce();
    expect(textarea.selectionStart).toBe(textarea.value.length);
  });

  it("separates appended text from existing content with a blank line", () => {
    const textarea = document.createElement("textarea");
    textarea.value = "existing";
    const ctx = createComposerCtx(textarea);
    insertIntoComposer(ctx, "more");
    expect(textarea.value).toBe("existing\n\nmore");
  });

  it("does not add a blank line when existing content already ends with one", () => {
    const textarea = document.createElement("textarea");
    textarea.value = "existing\n";
    const ctx = createComposerCtx(textarea);
    insertIntoComposer(ctx, "more");
    expect(textarea.value).toBe("existing\nmore");
  });

  it("askPinkie switches to chat and references the active file when there is no selection", () => {
    const textarea = document.createElement("textarea");
    const setWorkspaceView = vi.fn();
    const place = vi.fn();
    const ctx = {
      ...createComposerCtx(textarea),
      setWorkspaceView,
      place,
      getActiveTab: () => ({ kind: "text" as const, path: "src/a.ts" }) as never,
      getEditor: () => null,
    };
    askPinkie(ctx);
    expect(setWorkspaceView).toHaveBeenCalledWith("chat");
    expect(place).toHaveBeenCalledOnce();
    expect(textarea.value).toContain("src/a.ts");
  });

  it("askPinkie inserts a fenced code block with a line range when there is a selection", () => {
    const textarea = document.createElement("textarea");
    const model = {
      getValueInRange: () => "const x = 1;",
      getLanguageId: () => "typescript",
      getLineCount: () => 1,
    };
    const editor = {
      getSelection: () => ({
        startLineNumber: 3,
        endLineNumber: 4,
        isEmpty: () => false,
      }),
      getModel: () => model,
      focus: vi.fn(),
      trigger: vi.fn(),
      revealLineInCenter: vi.fn(),
      setPosition: vi.fn(),
    };
    const ctx = {
      ...createComposerCtx(textarea),
      setWorkspaceView: vi.fn(),
      place: vi.fn(),
      getActiveTab: () => ({ kind: "text" as const, path: "src/b.ts", model }) as never,
      getEditor: () => editor as never,
    };
    askPinkie(ctx);
    expect(textarea.value).toContain("src/b.ts:L3-L4");
    expect(textarea.value).toContain("```typescript");
    expect(textarea.value).toContain("const x = 1;");
  });

  it("askPinkie just focuses the composer when there is no active tab", () => {
    const textarea = document.createElement("textarea");
    const ctx = {
      ...createComposerCtx(textarea),
      setWorkspaceView: vi.fn(),
      place: vi.fn(),
      getActiveTab: () => undefined,
      getEditor: () => null,
    };
    const focusSpy = vi.spyOn(textarea, "focus");
    askPinkie(ctx);
    expect(focusSpy).toHaveBeenCalledOnce();
    expect(textarea.value).toBe("");
  });
});

describe("createWorkbenchApi", () => {
  function createDeps() {
    return {
      rpc: vi.fn(),
      toast: vi.fn(),
      absolute: vi.fn(),
      findTab: vi.fn(),
      openFile: vi.fn(),
      openDiff: vi.fn(),
      statusFlash: vi.fn(),
      insertIntoComposer: vi.fn(),
      togglePanel: vi.fn(),
      terminalType: vi.fn(),
      renderStatus: vi.fn(),
      renderTabs: vi.fn(),
      basename: vi.fn(),
      dirname: vi.fn(),
      shellQuote: vi.fn(),
      keyLabel: vi.fn(),
      fileList: vi.fn(),
      saveActive: vi.fn(),
      getDirtyTextTabPaths: vi.fn(() => [] as string[]),
      setActivePath: vi.fn(),
      getActivePath: vi.fn(),
      openView: vi.fn(),
      showMenu: vi.fn(),
      codeModule: vi.fn(),
      getPageTab: vi.fn(),
      pushPageTab: vi.fn(),
      activate: vi.fn(),
      isPageActive: vi.fn(() => false),
      loadExtensions: vi.fn(),
      showExtensionSearch: vi.fn(),
      setEnabled: vi.fn(),
      isVisible: vi.fn(() => false),
      refreshAll: vi.fn(),
      getEditor: vi.fn(() => null),
      getMonaco: vi.fn(() => null),
      registerStatusItem: vi.fn(),
      unregisterStatusItem: vi.fn(),
    };
  }

  it("open/close/toggle delegate to setEnabled and isVisible", () => {
    const deps = createDeps();
    const api = createWorkbenchApi(deps);
    api.open();
    expect(deps.setEnabled).toHaveBeenCalledWith(true);
    api.close();
    expect(deps.setEnabled).toHaveBeenCalledWith(false);
    deps.isVisible.mockReturnValue(true);
    api.toggle();
    expect(deps.setEnabled).toHaveBeenLastCalledWith(false);
  });

  it("addStatusItem / removeStatusItem delegate to register/unregister", () => {
    const deps = createDeps();
    const api = createWorkbenchApi(deps);
    const item = { id: "x", render: () => document.createElement("div") };
    api.addStatusItem(item);
    expect(deps.registerStatusItem).toHaveBeenCalledWith(item);
    api.removeStatusItem("x");
    expect(deps.unregisterStatusItem).toHaveBeenCalledWith("x");
  });

  it("saveAll saves each dirty tab and restores the originally active path", async () => {
    const deps = createDeps();
    deps.getDirtyTextTabPaths.mockReturnValue(["a.ts", "b.ts"]);
    deps.getActivePath.mockReturnValue("c.ts");
    const api = createWorkbenchApi(deps);
    await api.saveAll();
    expect(deps.setActivePath).toHaveBeenNthCalledWith(1, "a.ts");
    expect(deps.setActivePath).toHaveBeenNthCalledWith(2, "b.ts");
    expect(deps.setActivePath).toHaveBeenNthCalledWith(3, "c.ts");
    expect(deps.saveActive).toHaveBeenCalledTimes(2);
  });

  it("refresh/showDiff/loadExtensions/showExtension delegate through", () => {
    const deps = createDeps();
    const api = createWorkbenchApi(deps);
    api.refresh();
    expect(deps.refreshAll).toHaveBeenCalledOnce();
    api.showDiff("d.ts");
    expect(deps.openDiff).toHaveBeenCalledWith("d.ts");
    api.loadExtensions();
    expect(deps.loadExtensions).toHaveBeenCalledWith(true);
    api.showExtension("q");
    expect(deps.showExtensionSearch).toHaveBeenCalledWith("q");
  });

  it("openPage creates a pinned page tab once and reuses it on repeat calls", async () => {
    const deps = createDeps();
    const api = createWorkbenchApi(deps);
    const render = vi.fn();
    const page = { id: "p1", title: "Page 1", iconName: "file", render };
    await api.openPage(page);
    expect(deps.pushPageTab).toHaveBeenCalledOnce();
    const pushedTab = deps.pushPageTab.mock.calls[0][0];
    expect(pushedTab.path).toBe("page:p1");
    expect(pushedTab.pinned).toBe(true);
    expect(deps.activate).toHaveBeenCalledWith("page:p1");

    deps.getPageTab.mockReturnValue(pushedTab);
    await api.openPage(page);
    expect(deps.pushPageTab).toHaveBeenCalledOnce();
  });

  it("refreshPage re-activates the current path only when that page is active", () => {
    const deps = createDeps();
    const api = createWorkbenchApi(deps);
    deps.isPageActive.mockReturnValue(false);
    api.refreshPage("p1");
    expect(deps.activate).not.toHaveBeenCalled();

    deps.isPageActive.mockReturnValue(true);
    deps.getActivePath.mockReturnValue("page:p1");
    api.refreshPage("p1");
    expect(deps.activate).toHaveBeenCalledWith("page:p1");
  });
});

describe("K6-25 CSS & hygiene invariants", () => {
  function readWorkbenchCss(): string {
    const candidates = [
      resolve(process.cwd(), "ui/src/styles/workbench.css"),
      resolve(process.cwd(), "src/styles/workbench.css"),
    ];
    const path = candidates.find((p) => existsSync(p));
    if (!path) {
      throw new Error("workbench.css not found at: " + candidates.join(", "));
    }
    return readFileSync(path, "utf8");
  }

  function readStylesCss(): string {
    const candidates = [
      resolve(process.cwd(), "ui/src/styles.css"),
      resolve(process.cwd(), "src/styles.css"),
    ];
    const path = candidates.find((p) => existsSync(p));
    if (!path) {
      throw new Error("styles.css not found at: " + candidates.join(", "));
    }
    return readFileSync(path, "utf8");
  }

  it("workbench.css exists and is non-empty", () => {
    const css = readWorkbenchCss();
    expect(css.length).toBeGreaterThan(0);
  });

  it("workbench.css has balanced braces", () => {
    const css = readWorkbenchCss();
    const opens = css.split("{").length - 1;
    const closes = css.split("}").length - 1;
    expect(opens).toBe(closes);
  });

  it("workbench.css contains no !important declarations", () => {
    const css = readWorkbenchCss();
    const needle = ["!", "important"].join("");
    expect(css).not.toContain(needle);
  });

  it("workbench.css contains no light-dark() usage", () => {
    const css = readWorkbenchCss();
    const needle = ["light-", "dark("].join("");
    expect(css).not.toContain(needle);
  });

  it("styles.css does not import workbench.css", () => {
    const css = readStylesCss();
    expect(css).not.toContain("workbench.css");
  });

  it("workbench-shell.ts and workbench.ts avoid MutationObserver and window.__ globals", () => {
    const shellCandidates = [
      resolve(process.cwd(), "ui/src/lib/workbench/workbench-shell.ts"),
      resolve(process.cwd(), "src/lib/workbench/workbench-shell.ts"),
    ];
    const coreCandidates = [
      resolve(process.cwd(), "ui/src/lib/workbench/workbench.ts"),
      resolve(process.cwd(), "src/lib/workbench/workbench.ts"),
    ];
    const shellPath = shellCandidates.find((p) => existsSync(p));
    const corePath = coreCandidates.find((p) => existsSync(p));
    if (!shellPath || !corePath) {
      throw new Error("workbench-shell.ts or workbench.ts not found");
    }
    const shellSrc = readFileSync(shellPath, "utf8");
    const coreSrc = readFileSync(corePath, "utf8");
    // Checks for actual instantiation/access rather than a bare substring,
    // so a comment merely documenting the absence of these (as workbench.ts
    // does) doesn't trip the invariant it is describing.
    const mutationObserverNeedle = ["new ", "Mutation", "Observer("].join("");
    const windowGlobalNeedle = ["window", ".__"].join("");
    for (const src of [shellSrc, coreSrc]) {
      expect(src).not.toContain(mutationObserverNeedle);
      expect(src).not.toContain(windowGlobalNeedle);
    }
  });
});
