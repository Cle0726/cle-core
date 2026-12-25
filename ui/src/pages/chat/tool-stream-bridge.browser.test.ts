import { html, render } from "lit";
import { expect, it, vi } from "vitest";
import { renderToolStreamRowDecor } from "./components/chat-tool-cards.ts";
import { hasLegacyToolStreamOwner, installToolStreamBridge } from "./tool-stream-bridge.ts";
import { TOOL_KIND_LABELS } from "./tool-stream-display.ts";

it("publishes the original ToolStream API without suppressing native decoration or duplicating a legacy owner", async () => {
  const api = Reflect.get(window, "__laolaoToolStream");
  expect(api?.KIND_CN).toEqual(TOOL_KIND_LABELS);
  expect(typeof api?.refresh).toBe("function");
  const host = document.createElement("div");
  const pane = document.createElement("openclaw-chat-pane") as HTMLElement & {
    requestUpdate?: () => void;
  };
  const repaint = vi.fn();
  pane.requestUpdate = repaint;
  document.body.append(host, pane);
  try {
    render(html`${renderToolStreamRowDecor("search", true)}`, host);
    expect(host.querySelectorAll(".chat-tool-dot")).toHaveLength(1);
    expect(host.querySelectorAll(".chat-tool-live-badge")).toHaveLength(1);
    api.refresh();
    api.refresh();
    await vi.waitFor(() => expect(repaint).toHaveBeenCalledTimes(1));
    const legacy = { refresh: vi.fn(), KIND_CN: {} };
    Reflect.set(window, "__laolaoToolStream", legacy);
    render(html`${renderToolStreamRowDecor("search", true)}`, host);
    expect(host.querySelector(".chat-tool-dot")).toBeNull();
    expect(Reflect.get(window, "__laolaoToolStream")).toBe(legacy);
    api.refresh();
    await new Promise((resolve) => {
      setTimeout(resolve, 120);
    });
    expect(repaint).toHaveBeenCalledTimes(1);
  } finally {
    Reflect.set(window, "__laolaoToolStream", api);
    pane.remove();
    host.remove();
  }
});

it("leaves an earlier legacy owner intact and can start cleanly in a native-only host", () => {
  const frame = document.createElement("iframe");
  document.body.append(frame);
  try {
    const win = frame.contentWindow!;
    const legacy = { refresh: vi.fn(), KIND_CN: { git: "git" } };
    Reflect.set(win, "__laolaoToolStream", legacy);
    installToolStreamBridge(win);
    expect(Reflect.get(win, "__laolaoToolStream")).toBe(legacy);
    expect(hasLegacyToolStreamOwner(win)).toBe(true);
    Reflect.deleteProperty(win, "__laolaoToolStream");
    installToolStreamBridge(win);
    const native = Reflect.get(win, "__laolaoToolStream");
    expect(native.KIND_CN).toEqual(TOOL_KIND_LABELS);
    expect(Object.isFrozen(native.KIND_CN)).toBe(true);
    expect(hasLegacyToolStreamOwner(win)).toBe(false);
    installToolStreamBridge(win);
    expect(Reflect.get(win, "__laolaoToolStream")).toBe(native);
  } finally {
    frame.remove();
  }
});
