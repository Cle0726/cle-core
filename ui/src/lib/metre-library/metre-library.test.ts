import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createMetreLibrary,
  type MetreLibraryDeps,
  type PinkieWorkbench,
} from "./metre-library.ts";

function createDeps(overrides: Partial<MetreLibraryDeps> = {}): MetreLibraryDeps {
  return {
    doc: document,
    win: window,
    now: () => Date.now(),
    setTimeout: ((...args: Parameters<typeof setTimeout>) =>
      globalThis.setTimeout(...args)) as typeof setTimeout,
    clearTimeout: ((...args: Parameters<typeof clearTimeout>) =>
      globalThis.clearTimeout(...args)) as typeof clearTimeout,
    requestAnimationFrame: (cb: FrameRequestCallback) => globalThis.requestAnimationFrame(cb),
    cancelAnimationFrame: (id: number) => globalThis.cancelAnimationFrame(id),
    gwRequest: vi.fn().mockRejectedValue(new Error("未配置")),
    workbench: undefined,
    ...overrides,
  };
}

function flushMicrotasks(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

beforeEach(() => {
  document.documentElement.removeAttribute("data-laolao-mode");
});

afterEach(() => {
  document.body.innerHTML = "";
  document.documentElement.removeAttribute("data-laolao-mode");
  vi.restoreAllMocks();
});

describe("insideRoot（纯函数）", () => {
  it("文件在目录下返回 true", () => {
    const lib = createMetreLibrary(createDeps());
    expect(lib.insideRoot("/root/project/a.md", "/root/project")).toBe(true);
  });

  it("文件不在目录下返回 false", () => {
    const lib = createMetreLibrary(createDeps());
    expect(lib.insideRoot("/other/a.md", "/root/project")).toBe(false);
  });

  it("目录为空字符串时返回 false", () => {
    const lib = createMetreLibrary(createDeps());
    expect(lib.insideRoot("/root/project/a.md", "")).toBe(false);
  });

  it("反斜杠路径按 / 归一化后比较", () => {
    const lib = createMetreLibrary(createDeps());
    expect(lib.insideRoot("C:\\proj\\sub\\a.md", "C:\\proj")).toBe(true);
  });

  it("Windows 盘符路径大小写不敏感", () => {
    const lib = createMetreLibrary(createDeps());
    expect(lib.insideRoot("c:/proj/sub/a.md", "C:/PROJ")).toBe(true);
  });

  it("目录末尾多余斜杠不影响比较", () => {
    const lib = createMetreLibrary(createDeps());
    expect(lib.insideRoot("/root/project/a.md", "/root/project///")).toBe(true);
  });

  it("文件路径与目录完全相同（非子路径）时返回 false", () => {
    const lib = createMetreLibrary(createDeps());
    expect(lib.insideRoot("/root/project", "/root/project")).toBe(false);
  });

  it("非 Windows 绝对路径大小写敏感", () => {
    const lib = createMetreLibrary(createDeps());
    expect(lib.insideRoot("/Root/Project/a.md", "/root/project")).toBe(false);
  });
});

describe("openPreview（DOM 结构与 class 名）", () => {
  it("创建 .pk-mlib-preview 且带 dialog/aria-modal 属性", async () => {
    const gwRequest = vi.fn().mockReturnValue(new Promise(() => {}));
    const lib = createMetreLibrary(createDeps({ gwRequest }));
    void lib.openPreview("/root/a.md");
    const panel = document.querySelector(".pk-mlib-preview");
    expect(panel).not.toBeNull();
    expect(panel?.getAttribute("role")).toBe("dialog");
    expect(panel?.getAttribute("aria-modal")).toBe("true");
    lib.closePanel();
  });

  it("头部包含 title/tag/close 三块且 class 名逐字匹配", async () => {
    const gwRequest = vi.fn().mockReturnValue(new Promise(() => {}));
    const lib = createMetreLibrary(createDeps({ gwRequest }));
    void lib.openPreview("/root/a.md");
    expect(document.querySelector(".pk-mlib-preview__title")).not.toBeNull();
    expect(document.querySelector(".pk-mlib-preview__tag")?.textContent).toBe("当前文件 · 只读");
    expect(document.querySelector(".pk-mlib-preview__close")?.textContent).toBe("×");
    lib.closePanel();
  });

  it("读取成功为 text 时渲染 pre.pk-mlib-preview__text 且 note 隐藏", async () => {
    const gwRequest = vi
      .fn()
      .mockResolvedValue({ kind: "text", content: "hello", truncated: false });
    const lib = createMetreLibrary(createDeps({ gwRequest }));
    const outcome = await lib.openPreview("/root/a.md");
    expect(outcome).toBe("text");
    const pre = document.querySelector(".pk-mlib-preview__text");
    expect(pre?.textContent).toBe("hello");
    expect((document.querySelector(".pk-mlib-preview__note") as HTMLElement)?.hidden).toBe(true);
    lib.closePanel();
  });

  it("读取成功但 truncated 时 note 显示提示且不隐藏", async () => {
    const gwRequest = vi.fn().mockResolvedValue({ kind: "text", content: "x", truncated: true });
    const lib = createMetreLibrary(createDeps({ gwRequest }));
    const outcome = await lib.openPreview("/root/a.md");
    expect(outcome).toBe("text-truncated");
    const note = document.querySelector(".pk-mlib-preview__note") as HTMLElement;
    expect(note.hidden).toBe(false);
    expect(note.textContent).toBe("只显示前 256 KB，完整内容请在工作台或系统程序里打开");
    lib.closePanel();
  });

  it("读取成功为 image 时渲染 img.pk-mlib-preview__image", async () => {
    const gwRequest = vi
      .fn()
      .mockResolvedValue({ kind: "image", dataUrl: "data:image/png;base64,xx" });
    const lib = createMetreLibrary(createDeps({ gwRequest }));
    const outcome = await lib.openPreview("/root/a.png");
    expect(outcome).toBe("image");
    const img = document.querySelector(".pk-mlib-preview__image") as HTMLImageElement;
    expect(img.src).toBe("data:image/png;base64,xx");
    lib.closePanel();
  });

  it("读取结果为 too-large 时提示“文件太大”", async () => {
    const gwRequest = vi.fn().mockResolvedValue({ kind: "too-large" });
    const lib = createMetreLibrary(createDeps({ gwRequest }));
    const outcome = await lib.openPreview("/root/a.bin");
    expect(outcome).toBe("too-large");
    expect(document.querySelector(".pk-mlib-preview__note")?.textContent).toBe(
      "文件太大，这里不预览；请用系统默认程序打开",
    );
    lib.closePanel();
  });

  it("读取结果为其它类型时提示“这不是文本或图片”", async () => {
    const gwRequest = vi.fn().mockResolvedValue({ kind: "binary" });
    const lib = createMetreLibrary(createDeps({ gwRequest }));
    const outcome = await lib.openPreview("/root/a.bin");
    expect(outcome).toBe("binary");
    expect(document.querySelector(".pk-mlib-preview__note")?.textContent).toBe(
      "这不是文本或图片，这里不预览；请用系统默认程序打开",
    );
    lib.closePanel();
  });

  it("读取失败时 note 显示错误信息", async () => {
    const gwRequest = vi.fn().mockRejectedValue(new Error("网络断了"));
    const lib = createMetreLibrary(createDeps({ gwRequest }));
    const outcome = await lib.openPreview("/root/a.md");
    expect(outcome).toBe("error");
    expect(document.querySelector(".pk-mlib-preview__note")?.textContent).toBe(
      "读不到这个文件：网络断了",
    );
    lib.closePanel();
  });

  it("gwRequest 缺失时走“还没连上网关”错误分支", async () => {
    const lib = createMetreLibrary(createDeps({ gwRequest: undefined }));
    const outcome = await lib.openPreview("/root/a.md");
    expect(outcome).toBe("error");
    expect(document.querySelector(".pk-mlib-preview__note")?.textContent).toBe(
      "读不到这个文件：还没连上网关",
    );
    lib.closePanel();
  });

  it("再次打开会先关闭已有面板（页面只保留一个 .pk-mlib-preview）", async () => {
    const gwRequest = vi.fn().mockReturnValue(new Promise(() => {}));
    const lib = createMetreLibrary(createDeps({ gwRequest }));
    void lib.openPreview("/root/a.md");
    void lib.openPreview("/root/b.md");
    expect(document.querySelectorAll(".pk-mlib-preview").length).toBe(1);
    lib.closePanel();
  });

  it("点击遮罩本身（非内容）会关闭面板", async () => {
    const gwRequest = vi.fn().mockReturnValue(new Promise(() => {}));
    const lib = createMetreLibrary(createDeps({ gwRequest }));
    void lib.openPreview("/root/a.md");
    const panel = document.querySelector(".pk-mlib-preview") as HTMLElement;
    panel.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(document.querySelector(".pk-mlib-preview")).toBeNull();
  });

  it("点击关闭按钮会关闭面板并还原之前的 note 文案状态", async () => {
    const gwRequest = vi.fn().mockReturnValue(new Promise(() => {}));
    const lib = createMetreLibrary(createDeps({ gwRequest }));
    void lib.openPreview("/root/a.md");
    const close = document.querySelector(".pk-mlib-preview__close") as HTMLButtonElement;
    close.click();
    expect(document.querySelector(".pk-mlib-preview")).toBeNull();
  });

  function tabFrom(target: HTMLElement, init: KeyboardEventInit = {}): boolean {
    target.focus();
    const event = new KeyboardEvent("keydown", {
      key: "Tab",
      bubbles: true,
      cancelable: true,
      ...init,
    });
    target.dispatchEvent(event);
    return event.defaultPrevented;
  }

  it("图片的滚动区可从关闭键抵达，并能回到关闭键", async () => {
    const gwRequest = vi
      .fn()
      .mockResolvedValue({ kind: "image", dataUrl: "data:image/png;base64,xx" });
    const lib = createMetreLibrary(createDeps({ gwRequest }));
    try {
      await lib.openPreview("/fixture/image.png");
      const close = document.querySelector<HTMLButtonElement>(".pk-mlib-preview__close")!;
      const body = document.querySelector<HTMLElement>(".pk-mlib-preview__body")!;
      expect(body.tabIndex).toBe(0);
      expect(tabFrom(close)).toBe(false);
      expect(tabFrom(close, { shiftKey: true })).toBe(true);
      expect(document.activeElement).toBe(body);
      expect(tabFrom(body)).toBe(true);
      expect(document.activeElement).toBe(close);
    } finally {
      lib.closePanel();
    }
  });

  it("文本预览仅在两端回绕 Tab，保留中间的原生移动", async () => {
    const gwRequest = vi.fn().mockResolvedValue({ kind: "text", content: "合成文本" });
    const lib = createMetreLibrary(createDeps({ gwRequest }));
    try {
      await lib.openPreview("/fixture/readme.txt");
      const close = document.querySelector<HTMLButtonElement>(".pk-mlib-preview__close")!;
      const text = document.querySelector<HTMLElement>(".pk-mlib-preview__text")!;
      expect(tabFrom(close)).toBe(false);
      expect(tabFrom(text, { shiftKey: true })).toBe(false);
      expect(tabFrom(close, { shiftKey: true })).toBe(true);
      expect(document.activeElement).toBe(text);
      expect(tabFrom(text)).toBe(true);
      expect(document.activeElement).toBe(close);
    } finally {
      lib.closePanel();
    }
  });

  it("只有关闭键时双向 Tab 不离开预览，不拦截组合键或输入法", async () => {
    const lib = createMetreLibrary(createDeps());
    try {
      await lib.openPreview("/fixture/missing.txt");
      const close = document.querySelector<HTMLButtonElement>(".pk-mlib-preview__close")!;
      for (const init of [
        { ctrlKey: true },
        { altKey: true },
        { metaKey: true },
        { isComposing: true },
        { keyCode: 229 },
      ]) {
        expect(tabFrom(close, init)).toBe(false);
      }
      expect(tabFrom(close)).toBe(true);
      expect(tabFrom(close, { shiftKey: true })).toBe(true);
      expect(document.activeElement).toBe(close);
    } finally {
      lib.closePanel();
    }
  });

  it("按下 Escape 关闭面板", async () => {
    const gwRequest = vi.fn().mockReturnValue(new Promise(() => {}));
    const lib = createMetreLibrary(createDeps({ gwRequest }));
    void lib.openPreview("/root/a.md");
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(document.querySelector(".pk-mlib-preview")).toBeNull();
  });

  it("关闭后焦点回到 opener", async () => {
    const gwRequest = vi.fn().mockReturnValue(new Promise(() => {}));
    const lib = createMetreLibrary(createDeps({ gwRequest }));
    const opener = document.createElement("button");
    document.body.append(opener);
    void lib.openPreview("/root/a.md", opener);
    lib.closePanel();
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });

  it("已切换到新面板后旧请求 resolve 返回 closed，不再写旧面板", async () => {
    let resolveFirst: (value: unknown) => void = () => {};
    const gwRequest = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveFirst = resolve;
          }),
      )
      .mockResolvedValueOnce({ kind: "text", content: "second" });
    const lib = createMetreLibrary(createDeps({ gwRequest }));
    const firstPromise = lib.openPreview("/root/a.md");
    await lib.openPreview("/root/b.md");
    resolveFirst({ kind: "text", content: "first" });
    const firstOutcome = await firstPromise;
    expect(firstOutcome).toBe("closed");
    lib.closePanel();
  });
});

describe("openInBench", () => {
  it("workbench.show() 为 true 时走 bench 分支并调用 open", async () => {
    const open = vi.fn().mockResolvedValue(undefined);
    const workbench: PinkieWorkbench = { show: vi.fn().mockResolvedValue(true), open };
    const lib = createMetreLibrary(createDeps({ workbench }));
    const outcome = await lib.openInBench("C:\\proj\\a.md");
    expect(outcome).toBe("bench");
    expect(open).toHaveBeenCalledWith("C:/proj/a.md", { pinned: true });
  });

  it("workbench 存在且提供 rel() 时用 rel() 转换后的路径调用 open", async () => {
    const open = vi.fn().mockResolvedValue(undefined);
    const rel = vi.fn().mockReturnValue("a.md");
    const workbench: PinkieWorkbench = { show: vi.fn().mockResolvedValue(true), open, rel };
    const lib = createMetreLibrary(createDeps({ workbench }));
    await lib.openInBench("/proj/a.md");
    expect(rel).toHaveBeenCalledWith("/proj/a.md");
    expect(open).toHaveBeenCalledWith("a.md", { pinned: true });
  });

  it("workbench.show() 为 false 时走 openPreview 分支", async () => {
    const gwRequest = vi.fn().mockResolvedValue({ kind: "text", content: "x" });
    const workbench: PinkieWorkbench = { show: vi.fn().mockResolvedValue(false), open: vi.fn() };
    const lib = createMetreLibrary(createDeps({ workbench, gwRequest }));
    const outcome = await lib.openInBench("/proj/a.md");
    expect(outcome).toBe("preview");
    expect(document.querySelector(".pk-mlib-preview")).not.toBeNull();
    lib.closePanel();
  });

  it("workbench 未注入时走 openPreview 分支", async () => {
    const gwRequest = vi.fn().mockResolvedValue({ kind: "text", content: "x" });
    const lib = createMetreLibrary(createDeps({ workbench: undefined, gwRequest }));
    const outcome = await lib.openInBench("/proj/a.md");
    expect(outcome).toBe("preview");
    lib.closePanel();
  });
});

function buildViewerDom(versionLabel?: string) {
  const viewer = document.createElement("div");
  viewer.className = "pinkie-art-viewer";
  const view = document.createElement("div");
  view.className = "pinkie-art-view";
  const head = document.createElement("div");
  const actions = document.createElement("div");
  head.append(actions);
  view.append(head);
  viewer.append(view);
  if (versionLabel != null) {
    const label = document.createElement("span");
    label.className = "pinkie-art-versions__label";
    label.textContent = versionLabel;
    viewer.append(label);
  }
  document.body.append(viewer);
  return { viewer, view, head, actions };
}

describe("pinkie:art-viewer 事件", () => {
  it("非 Metre 模式时忽略，不插入 .pk-mlib-strip", async () => {
    const { actions } = buildViewerDom();
    const gwRequest = vi.fn().mockResolvedValue({ root: "/root/project" });
    const lib = createMetreLibrary(createDeps({ gwRequest }));
    lib.start();
    window.dispatchEvent(
      new CustomEvent("pinkie:art-viewer", {
        detail: { item: { path: "/root/project/a.md" }, actions },
      }),
    );
    await flushMicrotasks();
    expect(document.querySelector(".pk-mlib-strip")).toBeNull();
    lib.dispose();
  });

  it("item.path 缺失时忽略", async () => {
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    const { actions } = buildViewerDom();
    const gwRequest = vi.fn().mockResolvedValue({ root: "/root/project" });
    const lib = createMetreLibrary(createDeps({ gwRequest }));
    lib.start();
    window.dispatchEvent(new CustomEvent("pinkie:art-viewer", { detail: { item: {}, actions } }));
    await flushMicrotasks();
    expect(document.querySelector(".pk-mlib-strip")).toBeNull();
    lib.dispose();
  });

  it("非文本文件后缀（如 .png）时忽略", async () => {
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    const { actions } = buildViewerDom();
    const gwRequest = vi.fn().mockResolvedValue({ root: "/root/project" });
    const lib = createMetreLibrary(createDeps({ gwRequest }));
    lib.start();
    window.dispatchEvent(
      new CustomEvent("pinkie:art-viewer", {
        detail: { item: { path: "/root/project/a.png" }, actions },
      }),
    );
    await flushMicrotasks();
    expect(document.querySelector(".pk-mlib-strip")).toBeNull();
    lib.dispose();
  });

  it("文件不在项目根目录下时忽略", async () => {
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    const { actions } = buildViewerDom();
    const gwRequest = vi.fn().mockResolvedValue({ root: "/root/project" });
    const lib = createMetreLibrary(createDeps({ gwRequest }));
    lib.start();
    window.dispatchEvent(
      new CustomEvent("pinkie:art-viewer", { detail: { item: { path: "/other/a.md" }, actions } }),
    );
    await flushMicrotasks();
    expect(document.querySelector(".pk-mlib-strip")).toBeNull();
    lib.dispose();
  });

  it("已存在 .pk-mlib-strip 时不重复插入", async () => {
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    const { view, head, actions } = buildViewerDom();
    const existing = document.createElement("div");
    existing.className = "pk-mlib-strip";
    view.append(existing);
    const gwRequest = vi.fn().mockResolvedValue({ root: "/root/project" });
    const lib = createMetreLibrary(createDeps({ gwRequest }));
    lib.start();
    window.dispatchEvent(
      new CustomEvent("pinkie:art-viewer", {
        detail: { item: { path: "/root/project/a.md" }, actions },
      }),
    );
    await flushMicrotasks();
    expect(view.querySelectorAll(".pk-mlib-strip").length).toBe(1);
    expect(head.nextElementSibling).toBe(existing);
    lib.dispose();
  });

  it("命中时插入 .pk-mlib-strip，包含 note/key，key 的 dataset.path 与文件路径一致", async () => {
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    const { head, actions } = buildViewerDom("版本 3 / 3");
    const gwRequest = vi.fn().mockResolvedValue({ root: "/root/project" });
    const lib = createMetreLibrary(createDeps({ gwRequest }));
    lib.start();
    window.dispatchEvent(
      new CustomEvent("pinkie:art-viewer", {
        detail: { item: { path: "/root/project/a.md" }, actions },
      }),
    );
    await flushMicrotasks();
    const strip = head.nextElementSibling as HTMLElement;
    expect(strip.className).toBe("pk-mlib-strip");
    const key = strip.querySelector(".pk-mlib-open") as HTMLButtonElement;
    expect(key.dataset.path).toBe("/root/project/a.md");
    expect(key.textContent).toBe("在工作台打开");
    expect(strip.querySelector(".pk-mlib-strip__note")?.textContent).toBe(
      "这个文件在当前项目里，可以在工作台里看、改",
    );
    lib.dispose();
  });

  it("查看器停在旧版本时键文案显示“打开当前文件”并带版本号", async () => {
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    const { head, actions } = buildViewerDom("版本 2 / 3");
    const gwRequest = vi.fn().mockResolvedValue({ root: "/root/project" });
    const lib = createMetreLibrary(createDeps({ gwRequest }));
    lib.start();
    window.dispatchEvent(
      new CustomEvent("pinkie:art-viewer", {
        detail: { item: { path: "/root/project/a.md" }, actions },
      }),
    );
    await flushMicrotasks();
    const strip = head.nextElementSibling as HTMLElement;
    const key = strip.querySelector(".pk-mlib-open") as HTMLButtonElement;
    expect(key.textContent).toBe("打开当前文件");
    expect(key.getAttribute("aria-label")).toBe("打开当前文件（作品库里看的是第 2 版）");
    expect(strip.querySelector(".pk-mlib-strip__note")?.textContent).toBe(
      "作品库里看的是第 2 版；磁盘上的文件可能已经改过",
    );
    lib.dispose();
  });

  it("点击键后走 bench 分支时会向 .pinkie-art-viewer 派发 pointerdown", async () => {
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    const { viewer, head, actions } = buildViewerDom();
    const gwRequest = vi.fn().mockResolvedValue({ root: "/root/project" });
    const open = vi.fn().mockResolvedValue(undefined);
    const workbench: PinkieWorkbench = { show: vi.fn().mockResolvedValue(true), open };
    const lib = createMetreLibrary(createDeps({ gwRequest, workbench }));
    lib.start();
    window.dispatchEvent(
      new CustomEvent("pinkie:art-viewer", {
        detail: { item: { path: "/root/project/a.md" }, actions },
      }),
    );
    await flushMicrotasks();
    const strip = head.nextElementSibling as HTMLElement;
    const key = strip.querySelector(".pk-mlib-open") as HTMLButtonElement;
    const pointerSpy = vi.fn();
    viewer.addEventListener("pointerdown", pointerSpy);
    key.click();
    await flushMicrotasks();
    expect(open).toHaveBeenCalled();
    expect(pointerSpy).toHaveBeenCalled();
    lib.dispose();
  });

  it("点击键后走 preview 分支时不会向 .pinkie-art-viewer 派发 pointerdown", async () => {
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    const { viewer, head, actions } = buildViewerDom();
    const gwRequest = vi.fn().mockImplementation((method: string) => {
      if (method === "pinkie.fs.status") {
        return Promise.resolve({ root: "/root/project" });
      }
      return Promise.resolve({ kind: "text", content: "x" });
    });
    const lib = createMetreLibrary(createDeps({ gwRequest, workbench: undefined }));
    lib.start();
    window.dispatchEvent(
      new CustomEvent("pinkie:art-viewer", {
        detail: { item: { path: "/root/project/a.md" }, actions },
      }),
    );
    await flushMicrotasks();
    const strip = head.nextElementSibling as HTMLElement;
    const key = strip.querySelector(".pk-mlib-open") as HTMLButtonElement;
    const pointerSpy = vi.fn();
    viewer.addEventListener("pointerdown", pointerSpy);
    key.click();
    await flushMicrotasks();
    expect(pointerSpy).not.toHaveBeenCalled();
    lib.dispose();
    lib.closePanel();
  });

  it("viewer 内点击/键盘活动后用 requestAnimationFrame 重新刷新说明文案", async () => {
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    const { viewer, actions } = buildViewerDom("版本 1 / 2");
    const gwRequest = vi.fn().mockResolvedValue({ root: "/root/project" });
    const raf = vi.fn((cb: FrameRequestCallback) => globalThis.requestAnimationFrame(cb));
    const lib = createMetreLibrary(createDeps({ gwRequest, requestAnimationFrame: raf }));
    lib.start();
    window.dispatchEvent(
      new CustomEvent("pinkie:art-viewer", {
        detail: { item: { path: "/root/project/a.md" }, actions },
      }),
    );
    await flushMicrotasks();
    raf.mockClear();
    viewer.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(raf).toHaveBeenCalledTimes(1);
    viewer.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true }));
    expect(raf).toHaveBeenCalledTimes(2);
    lib.dispose();
  });
});

describe("start() / dispose() 生命周期", () => {
  it("start() 注册 pinkie:art-viewer 监听，重复调用不重复注册", async () => {
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    const { actions } = buildViewerDom();
    const gwRequest = vi.fn().mockResolvedValue({ root: "/root/project" });
    const lib = createMetreLibrary(createDeps({ gwRequest }));
    lib.start();
    lib.start();
    window.dispatchEvent(
      new CustomEvent("pinkie:art-viewer", {
        detail: { item: { path: "/root/project/a.md" }, actions },
      }),
    );
    await flushMicrotasks();
    expect(gwRequest).toHaveBeenCalledTimes(1);
    lib.dispose();
  });

  it("dispose() 后 pinkie:art-viewer 事件不再触发处理", async () => {
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    const { actions } = buildViewerDom();
    const gwRequest = vi.fn().mockResolvedValue({ root: "/root/project" });
    const lib = createMetreLibrary(createDeps({ gwRequest }));
    lib.start();
    lib.dispose();
    window.dispatchEvent(
      new CustomEvent("pinkie:art-viewer", {
        detail: { item: { path: "/root/project/a.md" }, actions },
      }),
    );
    await flushMicrotasks();
    expect(gwRequest).not.toHaveBeenCalled();
  });

  it("dispose() 会关闭预览面板（移除 .pk-mlib-preview）", async () => {
    const gwRequest = vi.fn().mockReturnValue(new Promise(() => {}));
    const lib = createMetreLibrary(createDeps({ gwRequest }));
    lib.start();
    void lib.openPreview("/root/a.md");
    expect(document.querySelector(".pk-mlib-preview")).not.toBeNull();
    lib.dispose();
    expect(document.querySelector(".pk-mlib-preview")).toBeNull();
  });

  it("dispose() 会移除 viewer 上注册的 click/keyup 监听（不再触发 requestAnimationFrame）", async () => {
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    const { viewer, actions } = buildViewerDom();
    const gwRequest = vi.fn().mockResolvedValue({ root: "/root/project" });
    const raf = vi.fn((cb: FrameRequestCallback) => globalThis.requestAnimationFrame(cb));
    const lib = createMetreLibrary(createDeps({ gwRequest, requestAnimationFrame: raf }));
    lib.start();
    window.dispatchEvent(
      new CustomEvent("pinkie:art-viewer", {
        detail: { item: { path: "/root/project/a.md" }, actions },
      }),
    );
    await flushMicrotasks();
    lib.dispose();
    raf.mockClear();
    viewer.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(raf).not.toHaveBeenCalled();
  });

  it("dispose() 在从未 start() 时调用是安全的（不抛异常）", () => {
    const lib = createMetreLibrary(createDeps());
    expect(() => lib.dispose()).not.toThrow();
  });

  it("projectRoot 会按 sessionKey 缓存：同一会话第二次命中不再调用 gwRequest", async () => {
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    const gwRequest = vi.fn().mockResolvedValue({ root: "/root/project" });
    const lib = createMetreLibrary(createDeps({ gwRequest }));
    lib.start();
    const first = buildViewerDom();
    window.dispatchEvent(
      new CustomEvent("pinkie:art-viewer", {
        detail: { item: { path: "/root/project/a.md" }, actions: first.actions },
      }),
    );
    await flushMicrotasks();
    const statusCalls = gwRequest.mock.calls.filter((c) => c[0] === "pinkie.fs.status").length;
    const second = buildViewerDom();
    window.dispatchEvent(
      new CustomEvent("pinkie:art-viewer", {
        detail: { item: { path: "/root/project/b.md" }, actions: second.actions },
      }),
    );
    await flushMicrotasks();
    const statusCallsAfter = gwRequest.mock.calls.filter((c) => c[0] === "pinkie.fs.status").length;
    expect(statusCallsAfter).toBe(statusCalls);
    lib.dispose();
  });

  it("workbench 提供同会话的 root 时跳过网关请求", async () => {
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    const { actions } = buildViewerDom();
    const gwRequest = vi.fn().mockResolvedValue({ root: "/should-not-use" });
    const workbench: PinkieWorkbench = {
      state: { key: "", info: { root: "/root/project" } },
      show: vi.fn(),
      open: vi.fn(),
    };
    const lib = createMetreLibrary(createDeps({ gwRequest, workbench }));
    lib.start();
    window.dispatchEvent(
      new CustomEvent("pinkie:art-viewer", {
        detail: { item: { path: "/root/project/a.md" }, actions },
      }),
    );
    await flushMicrotasks();
    expect(gwRequest).not.toHaveBeenCalledWith(
      "pinkie.fs.status",
      expect.anything(),
      expect.anything(),
    );
    expect(document.querySelector(".pk-mlib-strip")).not.toBeNull();
    lib.dispose();
  });
});
