/* @vitest-environment jsdom */

// K6 laolao-link-viewer.js: preview dialog, rail launcher and video action
// wired into cle-core (link-viewer-preview.ts + link-viewer-controller.ts +
// the chat-session-workspace / chat-message templates).
import { render } from "lit";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderSessionWorkspaceRail } from "./components/chat-session-workspace.ts";
import {
  BROWSER_LAUNCHER_FALLBACK_URL,
  BROWSER_LAUNCHER_ID,
  createLinkViewerController,
  type LinkViewerControllerOptions,
} from "./link-viewer-controller.ts";
import {
  createLinkPreview,
  LINK_VIEWER_ID,
  type LinkPreviewOptions,
} from "./link-viewer-preview.ts";
import { EMBED_TIMEOUT_MS } from "./link-viewer.ts";

const mountedPreviews = new Set<ReturnType<typeof createLinkPreview>>();

afterEach(() => {
  for (const preview of mountedPreviews) {
    preview.close();
  }
  mountedPreviews.clear();
  document.body.innerHTML = "";
});

function previewHarness(overrides: Partial<LinkPreviewOptions> = {}) {
  const timers: Array<{ callback: () => void; ms: number; done: boolean }> = [];
  const copy = vi.fn(async () => true);
  const openWindow = vi.fn((): unknown => null);
  const preview = createLinkPreview({
    document,
    openWindow,
    copy,
    setTimer: (callback, ms) => {
      const timer = { callback, ms, done: false };
      timers.push(timer);
      return timer;
    },
    clearTimer: (id) => {
      (id as { done: boolean }).done = true;
    },
    frame: (callback) => {
      callback();
      return 0;
    },
    ...overrides,
  });
  mountedPreviews.add(preview);
  const run = (ms: number) => {
    for (const timer of timers) {
      if (!timer.done && timer.ms === ms) {
        timer.done = true;
        timer.callback();
      }
    }
  };
  const q = <T extends Element>(selector: string) =>
    document.querySelector<T>(`#${LINK_VIEWER_ID} ${selector}`);
  return { preview, copy, openWindow, run, q };
}

const flushPromises = () =>
  new Promise((resolve) => {
    setTimeout(resolve, 0);
  });

describe("createLinkPreview", () => {
  it("builds the injection's dialog with the URL as text, not markup", () => {
    const h = previewHarness();
    const url = 'https://example.com/?q="<b>x</b>"';
    h.preview.open(url);
    const viewer = document.getElementById(LINK_VIEWER_ID);
    expect(viewer?.className).toBe("laolao-link-viewer is-open");
    expect(viewer?.getAttribute("role")).toBe("dialog");
    expect(viewer?.getAttribute("aria-modal")).toBe("true");
    expect(viewer?.getAttribute("aria-label")).toBe("碧琪的链接预览");
    const urlBox = h.q<HTMLElement>(".laolao-link-viewer__url");
    expect(urlBox?.textContent).toBe(url);
    expect(urlBox?.title).toBe(url);
    expect(urlBox?.querySelector("b")).toBeNull();
    expect(h.q(".laolao-link-viewer__external")?.textContent).toBe("↗ 在浏览器打开");
    expect(h.q<HTMLElement>(".laolao-link-viewer__external")?.title).toBe("尝试在系统浏览器打开");
    const close = h.q<HTMLElement>(".laolao-link-viewer__close");
    expect(close?.textContent).toBe("×");
    expect(close?.getAttribute("aria-label")).toBe("关闭预览");
    expect(h.q(".laolao-link-viewer__loading")?.textContent).toBe("正在加载预览…");
    const iframe = h.q<HTMLIFrameElement>(".laolao-link-viewer__iframe");
    expect(iframe?.getAttribute("src")).toBe(url);
    expect(iframe?.getAttribute("referrerpolicy")).toBe("no-referrer");
    expect(iframe?.getAttribute("sandbox")).toBe(
      "allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox",
    );
    expect(h.q<HTMLElement>(".laolao-link-viewer__fallback")?.style.display).toBe("none");
    expect(h.q(".laolao-link-viewer__fallback-title")?.textContent).toBe("该网站拒绝了嵌入预览");
    expect(h.q(".laolao-link-viewer__fallback-hint")?.textContent).toBe(
      "可能是 X-Frame-Options 或 CSP 限制。可以点上面「在浏览器打开」按钮，或者复制网址到浏览器手动打开。",
    );
    expect(h.q(".laolao-link-viewer__fallback-copy")?.textContent).toBe("复制网址");
  });

  it("shows the iframe on load and cancels the fallback timer", () => {
    const h = previewHarness();
    h.preview.open("https://example.com/");
    const iframe = h.q<HTMLIFrameElement>(".laolao-link-viewer__iframe")!;
    iframe.dispatchEvent(new Event("load"));
    expect(iframe.style.display).toBe("block");
    expect(h.q<HTMLElement>(".laolao-link-viewer__loading")?.style.display).toBe("none");
    h.run(EMBED_TIMEOUT_MS);
    expect(h.q<HTMLElement>(".laolao-link-viewer__fallback")?.style.display).toBe("none");
  });

  it("falls back after the embed timeout and a late load does not revive it", () => {
    const h = previewHarness();
    h.preview.open("https://blocked.example/");
    h.run(EMBED_TIMEOUT_MS);
    const fallback = h.q<HTMLElement>(".laolao-link-viewer__fallback")!;
    const iframe = h.q<HTMLIFrameElement>(".laolao-link-viewer__iframe")!;
    expect(fallback.style.display).toBe("flex");
    expect(iframe.style.display).toBe("none");
    expect(h.q<HTMLInputElement>(".laolao-link-viewer__fallback-url")?.value).toBe(
      "https://blocked.example/",
    );
    iframe.dispatchEvent(new Event("load"));
    expect(fallback.style.display).toBe("flex");
    expect(iframe.style.display).toBe("none");
  });

  it("external button closes when a window opened, else copies and flashes", async () => {
    const h = previewHarness();
    h.preview.open("https://example.com/");
    const external = h.q<HTMLButtonElement>(".laolao-link-viewer__external")!;
    external.click();
    expect(h.openWindow).toHaveBeenCalledWith("https://example.com/");
    await flushPromises();
    expect(h.copy).toHaveBeenCalledWith("https://example.com/");
    expect(external.textContent).toBe("✓ 已复制网址");
    h.run(1800);
    expect(external.textContent).toBe("↗ 在浏览器打开");

    h.openWindow.mockReturnValueOnce({});
    external.click();
    expect(document.getElementById(LINK_VIEWER_ID)?.classList.contains("is-open")).toBe(false);
    h.run(180);
    expect(document.getElementById(LINK_VIEWER_ID)).toBeNull();
  });

  it("fallback copy button reports failure with the injection's copy", async () => {
    const h = previewHarness({ copy: async () => false });
    h.preview.open("https://example.com/");
    const copyBtn = h.q<HTMLButtonElement>(".laolao-link-viewer__fallback-copy")!;
    copyBtn.click();
    await flushPromises();
    expect(copyBtn.textContent).toBe("复制失败");
    h.run(1800);
    expect(copyBtn.textContent).toBe("复制网址");
  });

  it("closes from the close button, the backdrop and Escape; reopening keeps one dialog", () => {
    const h = previewHarness();
    h.preview.open("https://a.example/");
    h.q<HTMLButtonElement>(".laolao-link-viewer__close")!.click();
    expect(document.getElementById(LINK_VIEWER_ID)?.classList.contains("is-open")).toBe(false);

    h.preview.open("https://b.example/");
    expect(document.querySelectorAll(`#${LINK_VIEWER_ID}`)).toHaveLength(1);
    h.q<HTMLElement>(".laolao-link-viewer__header")!.click();
    expect(document.getElementById(LINK_VIEWER_ID)?.classList.contains("is-open")).toBe(true);
    document.getElementById(LINK_VIEWER_ID)!.click();
    expect(document.getElementById(LINK_VIEWER_ID)?.classList.contains("is-open")).toBe(false);

    h.preview.open("https://c.example/");
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(document.getElementById(LINK_VIEWER_ID)?.classList.contains("is-open")).toBe(false);
    h.run(180);
    expect(document.getElementById(LINK_VIEWER_ID)).toBeNull();
  });

  it("focuses the preview and isolates parent Escape from earlier document listeners", () => {
    const h = previewHarness();
    const trigger = document.createElement("a");
    trigger.href = "https://example.com/";
    document.body.append(trigger);
    const chatEscape = vi.fn();
    document.addEventListener("keydown", chatEscape, true);
    try {
      // Pointer activation may not focus the trigger on WebKit.
      h.preview.open(trigger.href, trigger);
      const close = h.q<HTMLButtonElement>(".laolao-link-viewer__close")!;
      expect(document.activeElement).toBe(close);
      const escape = new KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
        cancelable: true,
      });
      close.dispatchEvent(escape);
      expect(escape.defaultPrevented).toBe(true);
      expect(chatEscape).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(trigger);
      h.run(180);
      expect(document.getElementById(LINK_VIEWER_ID)).toBeNull();

      trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      expect(chatEscape).toHaveBeenCalledTimes(1);
    } finally {
      document.removeEventListener("keydown", chatEscape, true);
      h.preview.close();
    }
  });

  it("closes on outside Escape without consuming the event or reclaiming focus", () => {
    const h = previewHarness();
    const trigger = document.createElement("button");
    const outside = document.createElement("button");
    document.body.append(trigger, outside);
    try {
      h.preview.open("https://example.com/", trigger);
      outside.focus();
      const escape = new KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
        cancelable: true,
      });
      outside.dispatchEvent(escape);
      expect(escape.defaultPrevented).toBe(false);
      expect(document.activeElement).toBe(outside);
      h.run(180);
      expect(document.getElementById(LINK_VIEWER_ID)).toBeNull();

      h.preview.open("https://example.com/", trigger);
      outside.focus();
      // If focus later returns to the preview, still do not resurrect the old trigger.
      const close = h.q<HTMLButtonElement>(".laolao-link-viewer__close")!;
      close.focus();
      close.click();
      h.run(180);
      expect(document.activeElement).not.toBe(trigger);
    } finally {
      h.preview.close();
    }
  });
});

function controllerHarness(overrides: Partial<LinkViewerControllerOptions> = {}) {
  const bridge = vi.fn();
  const external = vi.fn();
  const preview = vi.fn(() => true);
  const controller = createLinkViewerController({
    browserBridge: () => ({ postMessage: bridge }),
    platform: () => "",
    baseHref: () => "http://127.0.0.1:18789/chat",
    openExternal: external,
    showPreview: preview,
    legacyActive: () => false,
    ...overrides,
  });
  return { controller, bridge, external, preview };
}

function clickOn(el: Element): MouseEvent {
  const event = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
  el.dispatchEvent(event);
  return event;
}

function videoCard(src: string): HTMLButtonElement {
  const card = document.createElement("div");
  card.className = "chat-assistant-attachment-card chat-assistant-attachment-card--video";
  card.innerHTML = `<video controls src="${src}"></video><a class="chat-assistant-attachment-card__link" href="${src}">clip</a><button type="button" class="laolao-video-workspace-open">在侧栏打开</button>`;
  document.body.append(card);
  return card.querySelector("button")!;
}

describe("link-viewer controller: launcher and video action", () => {
  it("globe launcher opens an empty native workspace through the bridge", () => {
    const h = controllerHarness();
    const button = document.createElement("button");
    button.id = BROWSER_LAUNCHER_ID;
    button.innerHTML = "<svg><circle></circle></svg>";
    document.body.append(button);
    const event = clickOn(button.querySelector("circle")!);
    expect(h.controller.handleClick(event)).toBe(true);
    expect(h.bridge).toHaveBeenCalledWith({ action: "open" });
    expect(event.defaultPrevented).toBe(true);
  });

  it("globe launcher without a bridge opens the start page (Windows: system browser)", () => {
    const h = controllerHarness({ browserBridge: () => null });
    const button = document.createElement("button");
    button.id = BROWSER_LAUNCHER_ID;
    document.body.append(button);
    h.controller.handleClick(clickOn(button));
    expect(h.preview).toHaveBeenCalledWith(BROWSER_LAUNCHER_FALLBACK_URL, button);

    const win = controllerHarness({
      browserBridge: () => null,
      platform: () => "windows",
      hasExternalOpener: () => true,
    });
    win.controller.handleClick(clickOn(button));
    expect(win.external).toHaveBeenCalledWith("https://www.google.com/");
    expect(win.preview).not.toHaveBeenCalled();
  });

  it("video action resolves a relative media URL against the page and opens it", () => {
    const h = controllerHarness();
    const event = clickOn(videoCard("/media/clip.mp4"));
    expect(h.controller.handleClick(event)).toBe(true);
    expect(event.defaultPrevented).toBe(true);
    expect(h.bridge).toHaveBeenCalledWith({
      action: "open",
      url: "http://127.0.0.1:18789/media/clip.mp4",
    });
  });

  it("video action ignores non-http(s)/file media", () => {
    const h = controllerHarness();
    h.controller.handleClick(clickOn(videoCard("blob:http://x/1")));
    expect(h.bridge).not.toHaveBeenCalled();
    expect(h.preview).not.toHaveBeenCalled();
  });

  it("openUrl follows bridge, then Windows system browser, then preview", () => {
    expect(controllerHarness().controller.openUrl("https://a.example/")).toBe(true);
    const none = controllerHarness({ browserBridge: () => null, showPreview: () => false });
    expect(none.controller.openUrl("https://a.example/")).toBe(false);
    const file = controllerHarness({ browserBridge: () => null, platform: () => "windows" });
    file.controller.openUrl("file:///C:/a.html");
    expect(file.external).not.toHaveBeenCalled();
    expect(file.preview).toHaveBeenCalledWith("file:///C:/a.html");
  });

  it("does nothing while a legacy owner is active", () => {
    const h = controllerHarness({ legacyActive: () => true });
    const button = document.createElement("button");
    button.id = BROWSER_LAUNCHER_ID;
    document.body.append(button);
    expect(h.controller.handleClick(clickOn(button))).toBe(false);
    expect(h.bridge).not.toHaveBeenCalled();
  });
});

describe("workspace rail launcher", () => {
  const props = (collapsed: boolean) =>
    ({
      collapsed,
      sessionKey: "main",
      list: null,
      loading: false,
      error: null,
      activeId: null,
      onToggleCollapsed: () => {},
      onRefresh: () => {},
      onBrowsePath: () => {},
      onCopyPath: () => {},
      onOpenFile: () => {},
      onSearch: () => {},
      onOpenArtifact: () => {},
    }) as Parameters<typeof renderSessionWorkspaceRail>[0];

  it.each([true, false])("renders the globe as a direct rail child (collapsed=%s)", (collapsed) => {
    const host = document.createElement("div");
    document.body.append(host);
    render(renderSessionWorkspaceRail(props(collapsed)), host);
    const button = host.querySelector<HTMLButtonElement>(
      `.chat-workspace-rail > #${BROWSER_LAUNCHER_ID}`,
    );
    expect(button?.type).toBe("button");
    expect(button?.title).toBe("打开浏览器");
    expect(button?.getAttribute("aria-label")).toBe("打开浏览器");
    expect(button?.querySelector('svg[data-pinkie-ic="globe"]')).not.toBeNull();
  });
});
