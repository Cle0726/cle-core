// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installImageViewer } from "../chat/image-viewer-boot.ts";
import { installMaterialPreview } from "./material-preview-boot.ts";

const here = dirname(fileURLToPath(import.meta.url));

type Installed = NonNullable<ReturnType<typeof installMaterialPreview>>;

const PUBLIC_API_KEYS = [
  "closePreview",
  "decorateDeliveries",
  "decorateRail",
  "openPreview",
  "showActionMenu",
];

const installed: Installed[] = [];

function hostRecord(): Record<string, unknown> {
  return window as unknown as Record<string, unknown>;
}

function readPinkie(): Record<string, unknown> | undefined {
  const pinkie = hostRecord()["Pinkie"];
  if (typeof pinkie !== "object" || pinkie === null) {
    return undefined;
  }
  return pinkie as Record<string, unknown>;
}

function install(): Installed {
  const result = installMaterialPreview({ win: window, doc: document });
  expect(result).not.toBeNull();
  if (result === null) {
    throw new Error("installMaterialPreview returned null");
  }
  installed.push(result);
  return result;
}

async function flush(): Promise<void> {
  for (let i = 0; i < 5; i += 1) {
    await Promise.resolve();
  }
  await new Promise<void>((done) => {
    setTimeout(done, 0);
  });
  for (let i = 0; i < 5; i += 1) {
    await Promise.resolve();
  }
}

function buildRail(paths: string[]): HTMLElement {
  const rail = document.createElement("div");
  rail.className = "chat-workspace-rail";
  const pathEl = document.createElement("div");
  pathEl.className = "chat-workspace-rail__path";
  pathEl.textContent = "/mock/workspace";
  rail.append(pathEl);
  for (const name of paths) {
    const row = document.createElement("div");
    row.className = "chat-workspace-rail__file";
    row.title = name;
    const main = document.createElement("div");
    main.className = "chat-workspace-rail__file-main";
    const nameEl = document.createElement("span");
    nameEl.className = "chat-workspace-rail__file-name";
    nameEl.textContent = name;
    main.append(nameEl);
    row.append(main);
    rail.append(row);
  }
  document.body.append(rail);
  return rail;
}

function buildDelivery(path: string): HTMLElement {
  const card = document.createElement("div");
  card.className = "laolao-delivery-card";
  card.dataset.laolaoMaterialPath = path;
  document.body.append(card);
  return card;
}

const imageSource =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jPioAAAAASUVORK5CYII=";
async function deliveryImageStage(): Promise<HTMLButtonElement> {
  vi.stubGlobal("IntersectionObserver", undefined);
  const card = buildDelivery("/mock/delivered.png");
  const previewMaterial = vi.fn(({ action }: { action: string }) =>
    action === "open" ? { ok: true, url: imageSource } : { ok: true, size: 42 },
  );
  vi.stubGlobal("pywebview", { api: { preview_material: previewMaterial } });
  install().publicApi.decorateDeliveries();
  await vi.waitFor(() =>
    expect(card.querySelector(".laolao-delivery-card__image")?.getAttribute("src")).toBe(
      imageSource,
    ),
  );
  const stage = card.querySelector<HTMLButtonElement>(".laolao-delivery-card__stage");
  if (!stage) {
    throw new Error("missing image stage");
  }
  return stage;
}

beforeEach(() => {
  document.body.innerHTML = "";
  Reflect.deleteProperty(hostRecord(), "Pinkie");
  Reflect.deleteProperty(hostRecord(), "__laolaoMaterialPreviewResult");
});

afterEach(() => {
  while (installed.length > 0) {
    const entry = installed.pop();
    entry?.dispose();
  }
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
  Reflect.deleteProperty(hostRecord(), "Pinkie");
  Reflect.deleteProperty(hostRecord(), "__laolaoMaterialPreviewResult");
  Reflect.deleteProperty(hostRecord(), "__laolaoMaterialPreviewToast");
});

describe("installMaterialPreview", () => {
  it("returns null and preserves a pre-existing window.Pinkie.materialPreview", () => {
    const existing = Object.freeze({ marker: "pre-existing" });
    hostRecord()["Pinkie"] = { materialPreview: existing };

    const result = installMaterialPreview();

    expect(result).toBeNull();
    expect(readPinkie()?.["materialPreview"]).toBe(existing);
  });

  it("yields to a deferred legacy script before it publishes the API", () => {
    const script = document.createElement("script");
    script.defer = true;
    script.src = "/laolao-material-preview.js?v=fixture";
    document.body.append(script);

    const stillPending = installMaterialPreview();
    if (stillPending) {
      installed.push(stillPending);
    }
    expect(stillPending).toBeNull();
    expect(readPinkie()?.["materialPreview"]).toBeUndefined();
    expect(hostRecord()["__laolaoMaterialPreviewResult"]).toBeUndefined();

    script.type = "application/x-pinkie-legacy";
    expect(install().publicApi).toBe(readPinkie()?.["materialPreview"]);
  });

  it.each(["pinkie-native-bridge-ready", "pywebviewready"])(
    "refreshes existing cards once when %s announces a late bridge",
    async (eventName) => {
      const card = buildDelivery("/mock/composed.txt");
      const previewMaterial = vi.fn(() => ({ ok: true, size: 42 }));
      const result = install();
      result.publicApi.decorateDeliveries();
      expect(card.textContent).toContain("请在碧琪中打开");
      expect(card.querySelector(".laolao-delivery-card__name")?.getAttribute("role")).toBeNull();
      expect(previewMaterial).not.toHaveBeenCalled();

      vi.stubGlobal("pywebview", { api: { preview_material: previewMaterial } });
      window.dispatchEvent(new Event(eventName));
      window.dispatchEvent(new Event(eventName));

      await vi.waitFor(() => expect(card.textContent).toContain("42 字节"));
      expect(previewMaterial.mock.calls).toHaveLength(2);
      expect(previewMaterial).toHaveBeenNthCalledWith(1, {
        action: "check",
        path: "/mock/composed.txt",
        kind: "text",
      });
      expect(card.querySelector(".laolao-delivery-card__name")?.getAttribute("role")).toBe(
        "button",
      );
    },
  );

  it("uses the output bridge for a keyboard-opened delivery title without a second preview", async () => {
    const path = "/mock/composed.txt";
    const card = buildDelivery(path);
    const url = "data:text/plain;base64,Zml4dHVyZQ==";
    const previewMaterial = vi.fn(({ action }: { action: string }) =>
      action === "open" ? { ok: true, url } : { ok: true, size: 7 },
    );
    const fromNative = vi.fn(
      (body: HTMLElement, _target: unknown, _source: string, _signal: AbortSignal) => {
        body.textContent = "Rendered through output preview";
      },
    );
    const isDocument = vi.fn((candidate: string) => candidate === path);
    vi.stubGlobal("pywebview", { api: { preview_material: previewMaterial } });
    hostRecord()["Pinkie"] = { outputPreview: { isDocument, fromNative } };
    const result = install();
    result.publicApi.decorateDeliveries();
    const title = card.querySelector<HTMLElement>(".laolao-delivery-card__name");
    expect(title?.getAttribute("role")).toBe("button");
    expect(title?.tabIndex).toBe(0);
    title?.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
    );

    await vi.waitFor(() => expect(fromNative).toHaveBeenCalledTimes(1));
    const body = document.querySelector(".laolao-material-preview__body");
    expect(fromNative).toHaveBeenCalledWith(
      body,
      expect.objectContaining({ path, kind: "text" }),
      url,
      expect.any(AbortSignal),
    );
    expect(body?.textContent).toBe("Rendered through output preview");
    expect(body?.querySelector("iframe")).toBeNull();
    const signal = fromNative.mock.calls[0]?.[3];
    result.publicApi.closePreview();
    expect(signal?.aborted).toBe(true);
  });

  it("opens the actual native image viewer from an inline delivery and returns focus", async () => {
    const viewer = installImageViewer(hostRecord());
    const fallback = vi.fn();
    hostRecord()["__pinkieImageViewer"] = { open: fallback };
    try {
      expect(viewer).not.toBeNull();
      const stage = await deliveryImageStage();
      stage.focus();
      stage.click();
      const overlay = document.getElementById("laolao-image-viewer");
      expect(overlay?.getAttribute("role")).toBe("dialog");
      expect(overlay?.querySelector("img")?.src).toBe(imageSource);
      expect(overlay?.querySelector("img")?.alt).toBe("delivered.png");
      expect(fallback).not.toHaveBeenCalled();
      overlay?.querySelector("button")?.click();
      expect(document.getElementById("laolao-image-viewer")).toBeNull();
      expect(document.activeElement).toBe(stage);
    } finally {
      viewer?.dispose();
      Reflect.deleteProperty(hostRecord(), "__laolaoImageViewer");
      Reflect.deleteProperty(hostRecord(), "__pinkieImageViewer");
    }
  });
  it.each(["namespace", "historical"])(
    "uses the %s image-viewer bridge when canonical is absent",
    async (kind) => {
      const bridge = { open: vi.fn() };
      if (kind === "namespace") {
        hostRecord()["Pinkie"] = { imageViewer: bridge };
      } else {
        hostRecord()["__pinkieImageViewer"] = bridge;
      }
      try {
        const stage = await deliveryImageStage();
        stage.click();
        expect(bridge.open).toHaveBeenCalledTimes(1);
        expect(bridge.open).toHaveBeenCalledWith(imageSource, "delivered.png");
        expect(bridge.open.mock.contexts).toEqual([bridge]);
      } finally {
        Reflect.deleteProperty(hostRecord(), "__pinkieImageViewer");
      }
    },
  );

  it("forwards unrelated native replies and preserves a later callback owner on disposal", async () => {
    const previous = vi.fn();
    const laterToast = vi.fn();
    const postMessage = vi.fn<(payload: { requestId: string }) => void>();
    hostRecord()["__laolaoMaterialPreviewResult"] = previous;
    vi.stubGlobal("webkit", { messageHandlers: { laolaoMaterialPreview: { postMessage } } });
    const result = install();
    result.publicApi.openPreview(null, {
      path: "/mock/draft.txt",
      name: "draft.txt",
      kind: "text",
    });
    expect(postMessage).toHaveBeenCalledTimes(1);
    const requestId = postMessage.mock.calls[0]?.[0].requestId;
    expect(requestId).toEqual(expect.any(String));

    const onResult = hostRecord()["__laolaoMaterialPreviewResult"];
    expect(typeof onResult).toBe("function");
    if (typeof onResult === "function") {
      const unrelated = { requestId: "different-fixture", ok: true };
      onResult(unrelated);
      expect(previous).toHaveBeenCalledWith(unrelated);
      expect(document.querySelector("iframe")).toBeNull();
      onResult({ requestId, ok: true, url: "data:text/plain,fixture" });
    }
    await vi.waitFor(() => expect(document.querySelector("iframe")).not.toBeNull());

    hostRecord()["__laolaoMaterialPreviewToast"] = laterToast;
    result.dispose();
    expect(hostRecord()["__laolaoMaterialPreviewResult"]).toBe(previous);
    expect(hostRecord()["__laolaoMaterialPreviewToast"]).toBe(laterToast);
  });

  it("never reuses a pending native request ID across reinstalls in the same millisecond", async () => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(10000);
    try {
      const postMessage = vi.fn<(payload: { requestId: string }) => void>();
      vi.stubGlobal("webkit", { messageHandlers: { laolaoMaterialPreview: { postMessage } } });
      const first = install();
      first.publicApi.openPreview(null, { path: "/mock/a.txt", name: "a.txt", kind: "text" });
      first.dispose();
      const second = install();
      second.publicApi.openPreview(null, { path: "/mock/b.txt", name: "b.txt", kind: "text" });
      const [a, b] = postMessage.mock.calls.map(([payload]) => payload.requestId);
      expect(a).not.toBe(b);
      const receive = hostRecord()["__laolaoMaterialPreviewResult"];
      if (typeof receive !== "function") {
        throw new Error("missing reply callback");
      }
      receive({ requestId: a, ok: true, url: "data:text/plain,wrong" });
      await flush();
      expect(document.querySelector("iframe")).toBeNull();
      receive({ requestId: b, ok: true, url: "data:text/plain,right" });
      await flush();
      expect(document.querySelector("iframe")?.getAttribute("src")).toBe("data:text/plain,right");
    } finally {
      clock.mockRestore();
    }
  });

  it("does not start a queued Windows bridge call after disposal", async () => {
    const bridge = vi.fn(() => ({ ok: true, url: "data:text/plain,fixture" }));
    vi.stubGlobal("pywebview", { api: { preview_material: bridge } });
    const result = install();
    result.publicApi.openPreview(null, { path: "/mock/old.txt", name: "old.txt", kind: "text" });
    result.dispose();
    await flush();
    expect(bridge).not.toHaveBeenCalled();
  });

  it("does not remove a replacement owner's toast on a stale native callback", () => {
    const first = install();
    const stale = hostRecord()["__laolaoMaterialPreviewToast"];
    first.dispose();
    install();
    const current = hostRecord()["__laolaoMaterialPreviewToast"];
    if (typeof current !== "function" || typeof stale !== "function") {
      throw new Error("missing toast callback");
    }
    current({ message: "new owner" });
    stale({ message: "old owner" });
    expect(document.body.textContent).toContain("new owner");
  });

  it("does not reopen the material menu when a previous anchor resolves after Escape", async () => {
    const rail = buildRail(["first.txt", "second.txt"]);
    const pending = new Map<string, (result: { ok: boolean }) => void>();
    vi.stubGlobal("pywebview", {
      api: {
        preview_material: ({ path }: { path: string }) =>
          new Promise<{ ok: boolean }>((complete) => {
            pending.set(path, complete);
          }),
      },
    });
    const result = install();
    result.publicApi.decorateRail(rail);
    const actions = rail.querySelectorAll<HTMLButtonElement>("[data-laolao-file-actions='1']");
    expect(actions).toHaveLength(2);
    actions[0]?.click();
    actions[1]?.click();
    await flush();
    expect(pending.size).toBe(2);

    pending.get("/mock/workspace/second.txt")?.({ ok: true });
    await flush();
    expect(document.querySelector(".laolao-material-menu")).not.toBeNull();
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(document.querySelector(".laolao-material-menu")).toBeNull();

    pending.get("/mock/workspace/first.txt")?.({ ok: true });
    await flush();
    expect(document.querySelector(".laolao-material-menu")).toBeNull();
  });

  it("dismisses a visible action menu on outside pointerdown in capture, but leaves menu items clickable", async () => {
    const result = install();
    const anchor = document.createElement("button");
    document.body.append(anchor);
    const target = { path: "/mock/spec.md", name: "spec.md", kind: "text" };
    result.publicApi.showActionMenu(target, anchor);
    const menu = document.querySelector(".laolao-material-menu");
    expect(menu).not.toBeNull();
    menu
      ?.querySelector("[role=menuitem]")
      ?.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
    expect(menu?.isConnected).toBe(true);

    const outside = document.createElement("button");
    document.body.append(outside);
    // The listener must run before another widget stops propagation.
    outside.addEventListener("pointerdown", (event) => event.stopPropagation());
    outside.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
    expect(menu?.isConnected).toBe(false);
  });

  it.each([true, false])(
    "does not show a late check menu or error after outside pointerdown (ok=%s)",
    async (ok) => {
      const rail = buildRail(["first.txt"]);
      let complete: ((result: { ok: boolean }) => void) | undefined;
      const previewMaterial = vi.fn(
        () =>
          new Promise<{ ok: boolean }>((settle) => {
            complete = settle;
          }),
      );
      vi.stubGlobal("pywebview", { api: { preview_material: previewMaterial } });
      const result = install();
      result.publicApi.decorateRail(rail);
      rail.querySelector<HTMLButtonElement>("[data-laolao-file-actions='1']")?.click();
      await flush();
      expect(previewMaterial).toHaveBeenCalledTimes(1);
      expect(complete).toBeTypeOf("function");
      document.body.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
      complete?.({ ok });
      await flush();
      expect(document.querySelector(".laolao-material-menu")).toBeNull();
      expect(document.querySelector(".laolao-material-menu--error")).toBeNull();
    },
  );

  it("preflights a Windows replay link and opens only after explicit preview selection", async () => {
    const bridge = vi.fn(({ action }: { action: string }) =>
      action === "open" ? { ok: true, url: "data:video/mp4;base64,AAAA" } : { ok: true },
    );
    vi.stubGlobal("pywebview", { api: { preview_material: bridge } });
    document.body.innerHTML =
      '<div class="chat-message"><div class="chat-bubble"><a href="/C:/mock/replay%20clip.mp4">Replay</a></div></div>';
    const anchor = document.querySelector<HTMLAnchorElement>("a")!;
    anchor.addEventListener("click", (event) => event.preventDefault());
    install();
    anchor.click();
    await flush();
    expect(bridge.mock.calls.map(([request]) => request)).toEqual([
      expect.objectContaining({ action: "check", path: "C:/mock/replay clip.mp4" }),
    ]);
    document.querySelector<HTMLButtonElement>('[role="menuitem"]')?.click();
    await flush();
    expect(bridge.mock.calls.map(([request]) => request)).toEqual([
      expect.objectContaining({ action: "check", path: "C:/mock/replay clip.mp4" }),
      expect.objectContaining({ action: "open", path: "C:/mock/replay clip.mp4" }),
    ]);
  });

  it("resolves relative markdown file links against the active project scope and probes duplicated folder prefixes", async () => {
    const scope = document.createElement("div");
    scope.id = "laolao-project-scope";
    scope.textContent = "当前项目 · /Volumes/w w w/技能大赛";
    document.body.append(scope);

    const bubble = document.createElement("div");
    bubble.className = "chat-bubble";
    bubble.innerHTML =
      '<button type="button" class="markdown-file-link" data-file-path="技能大赛/备赛记录/T6汇报讲稿_优化版v2.md"><code>技能大赛/备赛记录/T6汇报讲稿_优化版v2.md</code></button>';
    document.body.append(bubble);

    const existing = "/Volumes/w w w/技能大赛/备赛记录/T6汇报讲稿_优化版v2.md";
    const bridge = vi.fn(({ action, path }: { action: string; path: string }) => {
      if (action === "check") {
        return path === existing
          ? { ok: true, name: "T6汇报讲稿_优化版v2.md", size: 6343 }
          : { ok: false, message: "这个文件已经不在原来的位置了。" };
      }
      return { ok: true };
    });
    vi.stubGlobal("pywebview", { api: { preview_material: bridge } });
    install();

    bubble.querySelector<HTMLElement>("code")!.click();
    await flush();

    expect(bridge.mock.calls.map(([req]) => [req.action, req.path])).toEqual([
      ["check", "/Volumes/w w w/技能大赛/技能大赛/备赛记录/T6汇报讲稿_优化版v2.md"],
      ["check", existing],
    ]);
    const menuItems = [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
    expect(menuItems.map((b) => b.textContent)).toEqual(["预览", "保存到下载", "在访达中显示"]);
    menuItems[2]?.click();
    await flush();
    expect(bridge).toHaveBeenLastCalledWith(
      expect.objectContaining({ action: "reveal", path: existing }),
    );
  });

  it.each(["https://example.invalid/file", "//example.invalid/file"])(
    "does not capture web links containing path-like code (%s)",
    async (href) => {
      const bridge = vi.fn(() => ({ ok: true }));
      vi.stubGlobal("pywebview", { api: { preview_material: bridge } });
      document.body.innerHTML = '<div class="chat-bubble"><a><code>/mock/file.txt</code></a></div>';
      const anchor = document.querySelector<HTMLAnchorElement>("a")!;
      anchor.href = href;
      const click = vi.fn((event: MouseEvent) => event.preventDefault());
      anchor.addEventListener("click", click);
      install();
      anchor
        .querySelector("code")!
        .dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      await flush();
      expect(click).toHaveBeenCalledOnce();
      expect(bridge).not.toHaveBeenCalled();
    },
  );

  it("keeps directory navigation with the native workbench", async () => {
    const bridge = vi.fn(() => ({ ok: true }));
    vi.stubGlobal("pywebview", { api: { preview_material: bridge } });
    const rail = buildRail(["folder"]);
    const row = rail.querySelector(".chat-workspace-rail__file")!;
    row.classList.add("chat-workspace-rail__file--directory");
    const opener = document.createElement("button");
    opener.className = "chat-workspace-rail__file-open";
    const browse = vi.fn();
    opener.addEventListener("click", browse);
    row.append(opener);
    install().publicApi.decorateRail(rail);
    opener.click();
    await flush();
    expect(browse).toHaveBeenCalledOnce();
    expect(row.querySelector("[data-laolao-file-actions]")).toBeNull();
    expect(bridge).not.toHaveBeenCalled();
  });

  it("discards check results and menu actions when a replay link is recycled", async () => {
    let settle: ((value: { ok: boolean }) => void) | undefined;
    const bridge = vi.fn(
      () =>
        new Promise<{ ok: boolean }>((complete) => {
          settle = complete;
        }),
    );
    vi.stubGlobal("pywebview", { api: { preview_material: bridge } });
    document.body.innerHTML = '<div class="chat-bubble"><a href="/mock/first.mp4">Replay</a></div>';
    const anchor = document.querySelector<HTMLAnchorElement>("a")!;
    anchor.addEventListener("click", (event) => event.preventDefault());
    install();
    anchor.click();
    await flush();
    anchor.setAttribute("href", "/mock/second.mp4");
    settle?.({ ok: true });
    await flush();
    expect(document.querySelector('[role="menu"]')).toBeNull();
    anchor.click();
    await flush();
    settle?.({ ok: true });
    await flush();
    const button = document.querySelector<HTMLButtonElement>('[role="menuitem"]')!;
    expect(button).not.toBeNull();
    anchor.setAttribute("href", "/mock/third.mp4");
    button.click();
    await flush();
    expect(bridge).toHaveBeenCalledTimes(2);
    expect(document.querySelector('[role="menu"]')).toBeNull();
  });

  it("keeps the newer local preview when an older browser acknowledgement arrives", async () => {
    const postMessage = vi.fn();
    vi.stubGlobal("webkit", { messageHandlers: { laolaoBrowserWorkspace: { postMessage } } });
    vi.stubGlobal("pywebview", { api: { preview_material: () => ({ ok: true }) } });
    const { publicApi } = install();
    const anchor = document.createElement("button");
    document.body.append(anchor);
    const first = { path: "/mock/first.mp4", name: "first.mp4", kind: "video" };
    publicApi.showActionMenu(first, anchor);
    document.querySelector<HTMLButtonElement>('[role="menuitem"]')?.click();
    expect(postMessage).toHaveBeenCalledWith({ action: "show-file", path: first.path });
    publicApi.openPreview(
      null,
      { path: "/mock/new.html", name: "new.html", kind: "html" },
      { ok: true, url: "data:text/html,fixture" },
    );
    await flush();
    window.dispatchEvent(
      new CustomEvent("laolao:browser-show-file", { detail: { path: first.path, ok: true } }),
    );
    await flush();
    expect(document.querySelector(".laolao-material-preview")?.getAttribute("aria-label")).toBe(
      "new.html 预览",
    );
  });

  it("stops drag capture on collapse and resets persisted size after reopening", async () => {
    const { publicApi } = install();
    const target = { path: "/mock/spec.html", name: "spec.html", kind: "html" };
    const registered = { ok: true, url: "data:text/html,fixture" };
    localStorage.removeItem("laolao-material-preview-size-v2");
    publicApi.openPreview(null, target, registered);
    const panel = document.querySelector<HTMLElement>(".laolao-material-preview")!;
    const expand = panel.querySelector<HTMLButtonElement>(".laolao-material-preview__expand")!;
    const handle = panel.querySelector<HTMLElement>(".laolao-material-preview__resize")!;
    let captured = false;
    Object.assign(handle, {
      setPointerCapture: () => {
        captured = true;
      },
      hasPointerCapture: () => captured,
      releasePointerCapture: () => {
        captured = false;
      },
    });
    vi.spyOn(panel, "getBoundingClientRect").mockReturnValue({
      width: 600,
      height: 500,
    } as DOMRect);
    const pointer = (name: string, x = 0, y = 0) =>
      handle.dispatchEvent(
        new PointerEvent(name, { pointerId: 4, button: 0, clientX: x, clientY: y, bubbles: true }),
      );
    expand.click();
    pointer("pointerdown");
    pointer("pointermove", 30, 20);
    expect(localStorage.getItem("laolao-material-preview-size-v2")).toBe(
      '{"width":630,"height":520}',
    );
    expand.click();
    pointer("pointermove", 90, 90);
    expect(captured).toBe(false);
    expect(document.documentElement.classList.contains("laolao-material-preview-resizing")).toBe(
      false,
    );
    expect(localStorage.getItem("laolao-material-preview-size-v2")).toBe(
      '{"width":630,"height":520}',
    );
    expand.click();
    expect(panel.style.getPropertyValue("--laolao-material-preview-width")).toBe("630px");
    pointer("pointerdown");
    pointer("lostpointercapture");
    pointer("pointermove", 120, 120);
    expect(localStorage.getItem("laolao-material-preview-size-v2")).toBe(
      '{"width":630,"height":520}',
    );
    publicApi.closePreview();
    localStorage.removeItem("laolao-material-preview-size-v2");
  });

  it("routes recognized document links directly and leaves default-app fallback explicit", async () => {
    const path = "/mock/draft.txt";
    const markdown = document.createElement("div");
    markdown.className = "markdown";
    const link = document.createElement("a");
    link.setAttribute("href", path);
    link.textContent = "draft.txt";
    markdown.append(link);
    document.body.append(markdown);
    const previewMaterial = vi.fn(() => ({ ok: true, url: "data:text/plain,fixture" }));
    const offerDefault = vi.fn();
    vi.stubGlobal("pywebview", { api: { preview_material: previewMaterial } });
    hostRecord()["Pinkie"] = {
      outputPreview: {
        isDocument: (candidate: string) => candidate === path,
        fromNative: () => Promise.reject(new Error("synthetic rendering failed")),
        offerDefault,
      },
    };
    install();
    link.click();

    await vi.waitFor(() => expect(offerDefault).toHaveBeenCalledTimes(1));
    expect(previewMaterial).toHaveBeenCalledExactlyOnceWith({ action: "open", path, kind: "text" });
    expect(document.querySelector(".laolao-material-menu")).toBeNull();
    expect(document.querySelector(".laolao-material-preview__error")?.textContent).toBe(
      "synthetic rendering failed",
    );
  });

  it.each([
    ["file:///C:/Users/test/word%20doc.docx", "C:/Users/test/word doc.docx", "word"],
    ["file:///tmp/%E8%A1%A8%E6%A0%BC.xlsx", "/tmp/表格.xlsx", "sheet"],
    ["/mock/slides%20one.pptx", "/mock/slides one.pptx", "slides"],
    ["file:///tmp/document.pdf", "/tmp/document.pdf", "pdf"],
  ])(
    "routes escaped Office/PDF links through the document renderer (%s)",
    async (href, path, kind) => {
      const markdown = document.createElement("div");
      markdown.className = "markdown";
      const link = document.createElement("a");
      link.setAttribute("href", href);
      markdown.append(link);
      document.body.append(markdown);
      const src = "data:application/octet-stream;base64,Zml4dHVyZQ==";
      const previewMaterial = vi.fn(() => ({ ok: true, src }));
      const fromNative = vi.fn((body: HTMLElement) => {
        body.textContent = "Rendered";
      });
      vi.stubGlobal("pywebview", { api: { preview_material: previewMaterial } });
      hostRecord()["Pinkie"] = {
        outputPreview: { isDocument: (candidate: string) => candidate === path, fromNative },
      };
      const result = install();
      link.click();
      await vi.waitFor(() => expect(fromNative).toHaveBeenCalledTimes(1));
      expect(previewMaterial).toHaveBeenCalledExactlyOnceWith({ action: "open", path, kind });
      const body = document.querySelector(".laolao-material-preview__body");
      expect(fromNative).toHaveBeenCalledWith(
        body,
        expect.objectContaining({ path, kind }),
        src,
        expect.any(AbortSignal),
      );
      expect(body?.textContent).toBe("Rendered");
      expect(body?.querySelector("iframe, img")).toBeNull();
      result.publicApi.closePreview();
      expect((fromNative.mock.calls[0] as unknown[])[3]).toMatchObject({ aborted: true });
    },
  );

  it("never opens an external app automatically when Office rendering is unavailable", async () => {
    const previewMaterial = vi.fn(() => ({
      ok: true,
      url: "data:application/octet-stream;base64,YQ==",
    }));
    vi.stubGlobal("pywebview", { api: { preview_material: previewMaterial } });
    const result = install();
    result.publicApi.openPreview(null, {
      path: "/mock/paper.docx",
      name: "paper.docx",
      kind: "word",
    });
    await vi.waitFor(() =>
      expect(document.querySelector(".laolao-material-preview__error")?.textContent).toBe(
        "此文档暂时无法预览。",
      ),
    );
    expect(previewMaterial).toHaveBeenCalledExactlyOnceWith({
      action: "open",
      path: "/mock/paper.docx",
      kind: "word",
    });
    expect(document.querySelector(".laolao-material-preview__body img")).toBeNull();
  });

  it("assigns a frozen public API and removes it on dispose", () => {
    const result = install();
    const api = readPinkie()?.["materialPreview"];

    expect(api).toBe(result.publicApi);
    expect(Object.isFrozen(api)).toBe(true);
    expect(Object.keys(result.publicApi).toSorted()).toEqual(PUBLIC_API_KEYS);
    for (const key of PUBLIC_API_KEYS) {
      expect(typeof Reflect.get(result.publicApi, key)).toBe("function");
    }

    result.dispose();
    installed.length = 0;

    expect(readPinkie()?.["materialPreview"]).toBeUndefined();
  });

  it("can be installed again after dispose", () => {
    const first = install();
    first.dispose();
    installed.length = 0;

    const second = install();

    expect(second.publicApi).not.toBe(first.publicApi);
    expect(readPinkie()?.["materialPreview"]).toBe(second.publicApi);
  });

  it("openPreview mounts a sandboxed HTML preview that closePreview and dispose remove", async () => {
    const result = install();

    await Promise.resolve(
      result.publicApi.openPreview(
        null,
        { path: "/mock/spec.html", name: "spec.html", kind: "html" },
        { ok: true, kind: "html", url: "data:text/html;charset=utf-8,<h1>Spec</h1>" },
      ),
    );
    await flush();

    const preview = document.querySelector(".laolao-material-preview");
    expect(preview).not.toBeNull();
    expect(preview?.textContent ?? "").toContain("spec.html");

    const frame = document.querySelector<HTMLIFrameElement>(
      "iframe.laolao-material-preview__document",
    );
    expect(frame).not.toBeNull();
    expect(frame?.getAttribute("sandbox")).toBe("allow-scripts");

    result.publicApi.closePreview();
    await flush();
    expect(document.querySelector(".laolao-material-preview")).toBeNull();

    result.dispose();
    installed.length = 0;
    expect(document.querySelector(".laolao-material-preview")).toBeNull();
    expect(document.querySelector("iframe.laolao-material-preview__document")).toBeNull();
  });

  it("showActionMenu mounts a material menu that dispose tears down", async () => {
    const result = install();
    const anchor = document.createElement("button");
    anchor.type = "button";
    anchor.textContent = "More";
    document.body.append(anchor);

    await Promise.resolve(
      result.publicApi.showActionMenu(
        { path: "/mock/spec.md", name: "spec.md", kind: "text" },
        anchor,
      ),
    );
    await flush();

    expect(document.querySelector(".laolao-material-menu")).not.toBeNull();

    result.dispose();
    installed.length = 0;
    await flush();

    expect(document.querySelector(".laolao-material-menu")).toBeNull();
    expect(anchor.isConnected).toBe(true);
  });

  it("decorateRail decorates workspace rail file rows idempotently", async () => {
    const result = install();
    const rail = buildRail(["spec.md", "spec.html"]);

    await Promise.resolve(result.publicApi.decorateRail(rail));
    await flush();

    const rows = Array.from(rail.querySelectorAll(".chat-workspace-rail__file"));
    expect(rows).toHaveLength(2);
    const firstCount = rail.querySelectorAll(".laolao-material-file__actions").length;
    expect(firstCount).toBeGreaterThan(0);
    for (const row of rows) {
      expect(row.querySelectorAll(".laolao-material-file__actions").length).toBeLessThanOrEqual(1);
    }

    await Promise.resolve(result.publicApi.decorateRail(rail));
    await flush();

    expect(rail.querySelectorAll(".laolao-material-file__actions")).toHaveLength(firstCount);
    for (const row of rows) {
      expect(row.querySelectorAll(".laolao-material-file__actions").length).toBeLessThanOrEqual(1);
    }
  });
});

describe("material preview stylesheet", () => {
  const materialCss = readFileSync(
    resolve(here, "../../styles/boot/715-material-preview.css"),
    "utf8",
  );
  const rootCss = readFileSync(resolve(here, "../../styles.css"), "utf8");

  it("lives under styles/boot/ and is not imported from styles.css", () => {
    expect(rootCss).not.toMatch(/material-preview\.css/);
  });

  it("contains no !important and no :host-context", () => {
    expect(materialCss.length).toBeGreaterThan(0);
    expect(materialCss.match(/!important/g) ?? []).toHaveLength(0);
    expect(materialCss.match(/:host-context/g) ?? []).toHaveLength(0);
  });
});
