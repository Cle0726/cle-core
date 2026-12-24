import { afterEach, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { createLinkViewerController } from "./link-viewer-controller.ts";
import { createLinkPreview, LINK_VIEWER_ID } from "./link-viewer-preview.ts";

afterEach(() => {
  for (const id of ["synthetic-trigger", "synthetic-outside", LINK_VIEWER_ID]) {
    document.getElementById(id)?.remove();
  }
});

it("outside Escape closes the preview, propagates and keeps outside focus", async () => {
  const trigger = document.createElement("button");
  trigger.id = "synthetic-trigger";
  const outside = document.createElement("button");
  outside.id = "synthetic-outside";
  document.body.append(trigger, outside);
  const preview = createLinkPreview();
  const parent = vi.fn();
  document.addEventListener("keydown", parent);
  try {
    preview.open("about:blank", trigger);
    outside.focus();
    await userEvent.keyboard("{Escape}");
    expect(document.activeElement).toBe(outside);
    expect(parent).toHaveBeenCalledOnce();
    expect(parent.mock.calls[0]?.[0].defaultPrevented).toBe(false);
    await expect.poll(() => document.getElementById(LINK_VIEWER_ID)).toBeNull();
  } finally {
    document.removeEventListener("keydown", parent);
    preview.close();
  }
});

it("Windows without a host opener enters native preview with keyboard and restores the link on Escape", async () => {
  const trigger = document.createElement("a");
  trigger.id = "synthetic-trigger";
  trigger.href = new URL("/synthetic-preview", window.location.href).href;
  trigger.textContent = "Synthetic link";
  trigger.target = "_blank";
  const container = document.createElement("div");
  container.className = "chat-bubble";
  container.append(trigger);
  document.body.append(container);
  // Exercise genuine keyboard dispatch and native modal ownership; never
  // navigate to the synthetic URL. A local blank iframe suffices for focus.
  vi.stubGlobal("pywebview", { api: {} });
  const preview = createLinkPreview();
  const external = vi.fn();
  const showPreview = vi.fn((url: string, opener?: HTMLElement) => {
    expect(url).toBe(trigger.href);
    preview.open("about:blank", opener);
    return true;
  });
  const controller = createLinkViewerController({
    browserBridge: () => null,
    platform: () => "windows",
    openExternal: external,
    showPreview,
  });
  const handle = (event: MouseEvent) => controller.handleClick(event);
  container.addEventListener("click", handle, true);
  try {
    trigger.focus();
    await userEvent.keyboard("{Enter}");
    expect(external).not.toHaveBeenCalled();
    expect(showPreview).toHaveBeenCalledOnce();
    const dialog = document.getElementById(LINK_VIEWER_ID)!;
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(document.activeElement?.getAttribute("aria-label")).toBe("关闭预览");
    await userEvent.keyboard("{Escape}");
    expect(document.activeElement).toBe(trigger);
    await expect.poll(() => document.getElementById(LINK_VIEWER_ID)).toBeNull();
  } finally {
    container.removeEventListener("click", handle, true);
    preview.close();
    container.remove();
    vi.unstubAllGlobals();
  }
});
