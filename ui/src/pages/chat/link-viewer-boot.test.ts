import { afterEach, expect, it, vi } from "vitest";
import { installLinkViewer, resetLinkViewerForTests } from "./link-viewer-boot.ts";
afterEach(() => {
  resetLinkViewerForTests();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});
it("routes an actual sidebar or reader link without a chat pane, and yields to legacy ownership", () => {
  const bridge = vi.fn();
  vi.stubGlobal("webkit", { messageHandlers: { laolaoBrowserWorkspace: { postMessage: bridge } } });
  installLinkViewer();
  installLinkViewer();
  for (const name of ["sidebar-markdown", "markdown-reader"]) {
    const root = document.createElement("div");
    root.className = name;
    const link = document.createElement("a");
    link.href = "https://example.invalid/" + name;
    root.append(link);
    document.body.append(root);
    const event = new MouseEvent("click", { bubbles: true, cancelable: true, detail: 0 });
    link.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  }
  expect(bridge).toHaveBeenCalledTimes(2);
  vi.stubGlobal("__pinkieLinkViewer", {});
  const event = new MouseEvent("click", { bubbles: true, cancelable: true });
  document.querySelector("a")!.dispatchEvent(event);
  expect(bridge).toHaveBeenCalledTimes(2);
  expect(event.defaultPrevented).toBe(false);
});
