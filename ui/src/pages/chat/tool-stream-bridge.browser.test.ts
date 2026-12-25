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

it("projects an independent expanded compatibility group with exact legacy dot, badge and footer contracts", async () => {
  const host = document.createElement("div");
  host.innerHTML = `
    <button class="chat-send-btn--stop">Stop</button>
    <div class="chat-group tool chat-group--activity"><div class="chat-group-messages">
      <div class="chat-activity-group"><button class="chat-activity-group__summary" aria-expanded="true">Activity: 2 tools</button>
        <div class="chat-activity-group__body"><div class="chat-bubble chat-bubble--tool-shell"><div class="chat-tools-inline">
          <button class="chat-tool-msg-summary"><span class="chat-tool-msg-summary__label">搜索网页</span><span class="chat-tool-msg-summary__names">fixture query</span></button></div></div>
          <div class="chat-bubble chat-bubble--tool-shell"><div class="chat-tools-inline">
          <button class="chat-tool-msg-summary"><span class="chat-tool-msg-summary__label">读取文件</span><span class="chat-tool-msg-summary__names">fixture.txt</span></button></div></div>
        </div>
      </div>
    </div></div>`;
  const key = "agent:main:tool-stream-compat";
  const oldUrl = location.href;
  const oldState = history.state;
  const oldRuns = Reflect.get(window, "__pinkieActiveChatRuns");
  const known = new Map([[key, false]]);
  document.body.append(host);
  history.replaceState(oldState, "", `?session=${encodeURIComponent(key)}`);
  Reflect.set(window, "__pinkieActiveChatRuns", known);
  const api = Reflect.get(window, "__laolaoToolStream");
  try {
    api.refresh();
    await vi.waitFor(() => expect(host.querySelectorAll(".laolao-tool-dot")).toHaveLength(2));
    // A session-scoped explicit false beats the stale Stop button.
    expect(host.querySelector(".laolao-tool-live-badge")).toBeNull();
    expect(host.querySelector(".laolao-tool-stream-footer")?.textContent).toBe(
      "共 2 项工具调用 · 搜索 1 · 读取 1",
    );
    known.set(key, true);
    api.refresh();
    api.refresh();
    await vi.waitFor(() =>
      expect(host.querySelector(".laolao-tool-stream-footer")?.textContent).toBe(
        "工具实时输出 · 已完成 2 项 · 搜索 1 · 读取 1",
      ),
    );
    const [search, read] = host.querySelectorAll(".chat-tool-msg-summary");
    expect(search.querySelector(".laolao-tool-dot")?.getAttribute("data-kind")).toBe("search");
    expect(read.querySelector(".laolao-tool-dot")?.getAttribute("data-kind")).toBe("read");
    expect(search.querySelector(".laolao-tool-live-badge")).toBeNull();
    expect(read.querySelector(".laolao-tool-live-badge")?.textContent).toBe("进行中");
    expect(read.classList.contains("laolao-tool-active")).toBe(true);
    expect(host.querySelectorAll(".laolao-tool-stream-footer")).toHaveLength(1);
    expect(host.querySelector(".chat-activity-group__summary")?.getAttribute("aria-expanded")).toBe(
      "true",
    );
  } finally {
    host.remove();
    history.replaceState(oldState, "", oldUrl);
    if (oldRuns === undefined) {
      Reflect.deleteProperty(window, "__pinkieActiveChatRuns");
    } else {
      Reflect.set(window, "__pinkieActiveChatRuns", oldRuns);
    }
  }
});
