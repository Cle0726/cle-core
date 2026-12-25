/* @vitest-environment jsdom */

// K6-15 link-viewer controller: TDD contract for the live click-delegation
// layer that reuses the pure link-viewer engine. No DOM observers, no globals.
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createLinkViewerController,
  type LinkViewerControllerOptions,
} from "./link-viewer-controller.ts";

function makeEvent({
  href,
  inContent = true,
  button = 0,
  metaKey = false,
}: {
  href: string;
  inContent?: boolean;
  button?: number;
  metaKey?: boolean;
}): MouseEvent {
  const container = document.createElement("div");
  if (inContent) {
    container.className = "chat-bubble";
  }
  const link = document.createElement("a");
  link.setAttribute("href", href);
  container.append(link);
  document.body.append(container);
  const event = new MouseEvent("click", { bubbles: true, cancelable: true, button, metaKey });
  link.dispatchEvent(event);
  return event;
}

function makeHarness(overrides: Partial<LinkViewerControllerOptions> = {}) {
  const bridge = vi.fn();
  const external = vi.fn();
  const preview = vi.fn(() => true);
  const options: LinkViewerControllerOptions = {
    browserBridge: () => ({ postMessage: bridge }),
    platform: () => "windows",
    baseHref: () => "https://app.example.com/chat",
    openExternal: external,
    showPreview: preview,
    ...overrides,
  };
  return { options, bridge, external, preview, controller: createLinkViewerController(options) };
}

describe("createLinkViewerController", () => {
  beforeEach(() => {
    document.body.replaceChildren();
  });

  it("ignores modified clicks without calling any open path", () => {
    const { controller, bridge, external, preview } = makeHarness();
    const event = makeEvent({ href: "https://example.com", metaKey: true });
    expect(controller.handleClick(event)).toBe(false);
    expect(bridge).not.toHaveBeenCalled();
    expect(external).not.toHaveBeenCalled();
    expect(preview).not.toHaveBeenCalled();
  });

  it("ignores links outside chat/markdown content", () => {
    const { controller, bridge, external, preview } = makeHarness();
    const event = makeEvent({ href: "https://example.com", inContent: false });
    expect(controller.handleClick(event)).toBe(false);
    expect(bridge).not.toHaveBeenCalled();
    expect(external).not.toHaveBeenCalled();
    expect(preview).not.toHaveBeenCalled();
  });

  it("delegates to the native browser workspace bridge when available", () => {
    const { controller, bridge, external, preview } = makeHarness();
    const event = makeEvent({ href: "https://example.com/page" });
    expect(controller.handleClick(event)).toBe(true);
    expect(bridge).toHaveBeenCalledWith({ action: "open", url: "https://example.com/page" });
    expect(external).not.toHaveBeenCalled();
    expect(preview).not.toHaveBeenCalled();
  });

  it("sends http(s) links to the external opener when there is no bridge on Windows", () => {
    vi.stubGlobal("pywebview", { api: { open_external: vi.fn() } });
    try {
      const { controller, external, bridge } = makeHarness({ browserBridge: () => null });
      const event = makeEvent({ href: "https://example.com/page" });
      expect(controller.handleClick(event)).toBe(true);
      expect(external).toHaveBeenCalledWith("https://example.com/page");
      expect(bridge).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("falls back to the preview on Windows when the external wrapper has no host API", () => {
    vi.stubGlobal("pywebview", { api: {} });
    try {
      const { controller, external, preview } = makeHarness({ browserBridge: () => null });
      const event = makeEvent({ href: "https://example.com/page" });
      expect(controller.handleClick(event)).toBe(true);
      expect(external).not.toHaveBeenCalled();
      expect(preview).toHaveBeenCalledWith("https://example.com/page", event.target);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("rechecks the host capability at click time when it appears late", () => {
    const host: { api: { open_external?: () => void } } = { api: {} };
    vi.stubGlobal("pywebview", host);
    try {
      const { controller, external, preview } = makeHarness({ browserBridge: () => null });
      expect(controller.handleClick(makeEvent({ href: "https://example.com/first" }))).toBe(true);
      expect(preview).toHaveBeenCalledOnce();
      host.api.open_external = vi.fn();
      expect(controller.handleClick(makeEvent({ href: "https://example.com/second" }))).toBe(true);
      expect(external).toHaveBeenCalledExactlyOnceWith("https://example.com/second");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("routes file links to the preview handler", () => {
    const { controller, preview, external } = makeHarness({ browserBridge: () => null });
    const event = makeEvent({ href: "file:///tmp/a.html" });
    expect(controller.handleClick(event)).toBe(true);
    expect(preview).toHaveBeenCalledWith("file:///tmp/a.html", event.target);
    expect(external).not.toHaveBeenCalled();
  });

  it("leaves the event alone when the preview handler declines", () => {
    const { controller } = makeHarness({ browserBridge: () => null, showPreview: () => false });
    const event = makeEvent({ href: "file:///tmp/a.html" });
    expect(controller.handleClick(event)).toBe(false);
  });

  it("ignores blocked protocols and relative non-attachment links", () => {
    const { controller, bridge, external, preview } = makeHarness({ browserBridge: () => null });
    for (const href of ["#x", "mailto:a@b.c", "javascript:alert(1)", "relative.txt"]) {
      expect(controller.handleClick(makeEvent({ href }))).toBe(false);
    }
    expect(bridge).not.toHaveBeenCalled();
    expect(external).not.toHaveBeenCalled();
    expect(preview).not.toHaveBeenCalled();
  });

  it("resolves relative attachment-card links", () => {
    const { controller, external } = makeHarness({
      browserBridge: () => null,
      hasExternalOpener: () => true,
    });
    const container = document.createElement("div");
    container.className = "chat-bubble";
    const card = document.createElement("div");
    card.className = "chat-assistant-attachment-card";
    const link = document.createElement("a");
    link.setAttribute("href", "media/clip.mp4");
    card.append(link);
    container.append(card);
    document.body.append(container);
    const event = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
    link.dispatchEvent(event);
    expect(controller.handleClick(event)).toBe(true);
    expect(external).toHaveBeenCalledWith("https://app.example.com/media/clip.mp4");
  });

  it("does not touch the event when unhandled", () => {
    const { controller } = makeHarness({ browserBridge: () => null });
    const event = makeEvent({ href: "#x" });
    expect(controller.handleClick(event)).toBe(false);
    expect(event.defaultPrevented).toBe(false);
  });
});

it("routes clicks and keyboard-generated clicks from all three document surfaces once, then detaches", () => {
  const bridge = vi.fn();
  const pane = document.createElement("section");
  document.body.replaceChildren(pane);
  const controller = createLinkViewerController({
    browserBridge: () => ({ postMessage: bridge }),
    document,
  });
  const linkAt = (parent: HTMLElement, name: string) => {
    const wrapper = document.createElement("div");
    wrapper.className = name;
    const link = document.createElement("a");
    link.href = `https://example.invalid/${name}`;
    wrapper.append(link);
    parent.append(wrapper);
    return link;
  };
  const links = [
    linkAt(pane, "chat-bubble"),
    linkAt(document.body, "sidebar-markdown"),
    linkAt(document.body, "markdown-reader"),
  ];
  for (const link of links) {
    const event = new MouseEvent("click", { bubbles: true, cancelable: true, detail: 0 });
    link.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  }
  expect(bridge.mock.calls.map(([value]) => value.url)).toEqual(links.map((link) => link.href));
  controller.dispose();
  const event = new MouseEvent("click", { bubbles: true, cancelable: true, detail: 0 });
  links[1].dispatchEvent(event);
  expect(event.defaultPrevented).toBe(false);
  expect(bridge).toHaveBeenCalledTimes(3);
});
