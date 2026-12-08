import { afterEach, describe, expect, it, vi } from "vitest";
import { createMetrePreviewController } from "./metre-preview-controller.ts";

afterEach(() => {
  document.documentElement.removeAttribute("data-laolao-mode");
  document.body.replaceChildren();
});

function buildPane(): HTMLElement {
  const pane = document.createElement("openclaw-chat-pane") as HTMLElement & {
    state?: { chatMessages?: unknown[] };
  };
  pane.setAttribute("active", "");
  pane.state = {
    chatMessages: [
      { role: "user", content: "起个服务" },
      { role: "toolResult", content: "Serving HTTP on 0.0.0.0 port 8123" },
      { role: "assistant", content: "好了", id: "a1" },
    ],
  };
  pane.innerHTML =
    '<div class="chat-group assistant"><div class="chat-bubble" data-message-id="msg:a1:0"></div></div>';
  document.body.append(pane);
  return pane;
}

describe("N11b metre-preview controller", () => {
  it("start registers the assistant-group watch and dispose removes rows", () => {
    const watch = vi.fn();
    const pane = buildPane();
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    const c = createMetrePreviewController({ domWatch: { watch } });
    c.start();
    expect(watch).toHaveBeenCalledWith(".chat-group.assistant", expect.any(Function), {
      immediate: true,
    });
    c.repaint();
    const chip = pane.querySelector<HTMLAnchorElement>(".pk-mprev-chip");
    expect(chip?.href).toBe("http://127.0.0.1:8123/");
    c.dispose();
    expect(pane.querySelector(".pk-mprev-row")).toBeNull();
  });

  it("does not paint outside metre mode", () => {
    const pane = buildPane();
    const c = createMetrePreviewController({ domWatch: { watch: vi.fn() } });
    c.start();
    c.repaint();
    expect(pane.querySelector(".pk-mprev-row")).toBeNull();
    c.dispose();
  });

  it("routes chip clicks to the injected windows browser bridge", () => {
    buildPane();
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    document.documentElement.dataset.pinkiePlatform = "windows";
    const browser_workspace = vi.fn();
    const c = createMetrePreviewController({
      domWatch: { watch: vi.fn() },
      windowsApi: { browser_workspace },
    });
    c.start();
    c.repaint();
    document.querySelector<HTMLAnchorElement>(".pk-mprev-chip")?.click();
    expect(browser_workspace).toHaveBeenCalledWith({
      action: "open",
      url: "http://127.0.0.1:8123/",
    });
    c.dispose();
    delete document.documentElement.dataset.pinkiePlatform;
  });
});
