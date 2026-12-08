import { afterEach, describe, expect, it, vi } from "vitest";
import {
  installMetrePreview,
  readBrowserBridges,
  startMetrePreview,
  type MetrePreviewTarget,
} from "./metre-preview-boot.ts";

const boots: Array<{ dispose: () => void } | null> = [];

function target(extra: Record<string, unknown> = {}): MetrePreviewTarget {
  return Object.assign(window, extra) as MetrePreviewTarget;
}

afterEach(() => {
  for (const b of boots.splice(0)) {
    b?.dispose();
  }
  const w = window as MetrePreviewTarget;
  delete w.Pinkie;
  delete w.webkit;
  delete w.pywebview;
  document.documentElement.removeAttribute("data-laolao-mode");
  delete document.documentElement.dataset.pinkiePlatform;
  document.body.replaceChildren();
});

function buildPane(): HTMLElement {
  const pane = document.createElement<HTMLElement>("openclaw-chat-pane");
  pane.setAttribute("active", "");
  // ChatPane.state is private; the boot only reads it, so inject the test host as a plain property.
  Object.assign(pane, {
    state: {
      chatMessages: [
        { role: "user", content: "起个服务" },
        { role: "toolResult", content: "Serving HTTP on 0.0.0.0 port 8123" },
        { role: "assistant", content: "好了", id: "a1" },
      ],
    },
  });
  pane.innerHTML =
    '<div class="chat-group assistant"><div class="chat-bubble" data-message-id="msg:a1:0"></div></div>';
  document.body.append(pane);
  return pane;
}

describe("N11b metre-preview boot", () => {
  it("claims Pinkie.metrePreview and watches assistant groups", () => {
    const watch = vi.fn();
    const boot = startMetrePreview(target(), { domWatch: { watch } });
    boots.push(boot);
    expect(boot).not.toBeNull();
    expect((window as MetrePreviewTarget).Pinkie?.metrePreview).toBe(boot?.preview);
    expect(watch).toHaveBeenCalledWith(".chat-group.assistant", expect.any(Function), {
      immediate: true,
    });
  });

  it("stays inert when the legacy injection already owns Pinkie.metrePreview", () => {
    const legacy = { start: vi.fn() };
    const watch = vi.fn();
    const pane = buildPane();
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    const boot = startMetrePreview(target({ Pinkie: { metrePreview: legacy } }), {
      domWatch: { watch },
    });
    expect(boot).toBeNull();
    expect(watch).not.toHaveBeenCalled();
    expect((window as MetrePreviewTarget).Pinkie?.metrePreview).toBe(legacy);
    expect(pane.querySelector(".pk-mprev-row")).toBeNull();
  });

  it("is a per-document singleton: a second start (e.g. a second pane) is refused", () => {
    const watch = vi.fn();
    const first = startMetrePreview(target(), { domWatch: { watch } });
    boots.push(first);
    const second = startMetrePreview(target(), { domWatch: { watch } });
    expect(first).not.toBeNull();
    expect(second).toBeNull();
    expect(watch).toHaveBeenCalledTimes(1);
  });

  it("dispose releases the slot and removes painted rows", () => {
    const pane = buildPane();
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    const boot = startMetrePreview(target(), { domWatch: { watch: vi.fn() } });
    boot?.preview.paint();
    expect(pane.querySelector<HTMLAnchorElement>(".pk-mprev-chip")?.href).toBe(
      "http://127.0.0.1:8123/",
    );
    boot?.dispose();
    expect(pane.querySelector(".pk-mprev-row")).toBeNull();
    expect((window as MetrePreviewTarget).Pinkie?.metrePreview).toBeUndefined();
  });

  it("readBrowserBridges reads the mac and windows bridges without publishing anything", () => {
    const postMessage = vi.fn();
    const browser_workspace = vi.fn();
    const t = target({
      webkit: { messageHandlers: { laolaoBrowserWorkspace: { postMessage } } },
      pywebview: { api: { browser_workspace } },
    });
    const keysBefore = Object.keys(t.Pinkie ?? {});
    const bridges = readBrowserBridges(t);
    expect(bridges.macAppBrowser?.postMessage).toBe(postMessage);
    bridges.windowsApi?.browser_workspace?.({ action: "open", url: "http://x/" });
    expect(browser_workspace).toHaveBeenCalledWith({ action: "open", url: "http://x/" });
    expect(Object.keys(t.Pinkie ?? {})).toEqual(keysBefore);
    expect(readBrowserBridges({} as MetrePreviewTarget).macAppBrowser).toBeUndefined();
  });

  it("opens the preview in the Windows in-app browser via pywebview.api", () => {
    buildPane();
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    document.documentElement.dataset.pinkiePlatform = "windows";
    const browser_workspace = vi.fn();
    const boot = startMetrePreview(target({ pywebview: { api: { browser_workspace } } }), {
      domWatch: { watch: vi.fn() },
    });
    boots.push(boot);
    boot?.preview.paint();
    document.querySelector<HTMLAnchorElement>(".pk-mprev-chip")?.click();
    expect(browser_workspace).toHaveBeenCalledWith({
      action: "open",
      url: "http://127.0.0.1:8123/",
    });
  });

  it("resolves pywebview.api at click time when it is attached after start", () => {
    buildPane();
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    document.documentElement.dataset.pinkiePlatform = "windows";
    const t = target();
    expect(t.pywebview).toBeUndefined();
    const boot = startMetrePreview(t, { domWatch: { watch: vi.fn() } });
    boots.push(boot);
    boot?.preview.paint();
    const browser_workspace = vi.fn();
    const open_external = vi.fn();
    t.pywebview = { api: { browser_workspace, open_external } };
    document.querySelector<HTMLAnchorElement>(".pk-mprev-chip")?.click();
    expect(browser_workspace).toHaveBeenCalledWith({
      action: "open",
      url: "http://127.0.0.1:8123/",
    });
    expect(open_external).not.toHaveBeenCalled();
  });

  it("opens the preview in the Mac in-app browser via webkit.messageHandlers", () => {
    buildPane();
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    const postMessage = vi.fn();
    const boot = startMetrePreview(
      target({ webkit: { messageHandlers: { laolaoBrowserWorkspace: { postMessage } } } }),
      { domWatch: { watch: vi.fn() } },
    );
    boots.push(boot);
    boot?.preview.paint();
    document.querySelector<HTMLAnchorElement>(".pk-mprev-chip")?.click();
    expect(postMessage).toHaveBeenCalledWith({ action: "open", url: "http://127.0.0.1:8123/" });
  });

  it("installMetrePreview waits for DOMContentLoaded before deciding", () => {
    const listeners: Array<() => void> = [];
    const fakeDoc = {
      readyState: "loading",
      addEventListener: (_t: string, cb: () => void) => listeners.push(cb),
    };
    const pinkie: Record<string, unknown> = {};
    const fake = { document: fakeDoc, Pinkie: pinkie } as unknown as MetrePreviewTarget;
    installMetrePreview(fake);
    expect(listeners).toHaveLength(1);
    expect(pinkie.metrePreview).toBeUndefined();
    pinkie.metrePreview = { legacy: true };
    expect(() => listeners[0]?.()).not.toThrow();
    expect(pinkie.metrePreview).toEqual({ legacy: true });
  });
});
