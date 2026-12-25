import { expect, it } from "vitest";
import { installChatViewport } from "./chat-viewport-boot.ts";
import { createChatViewport, OFFSCREEN_ATTR, type ChatViewportApi } from "./chat-viewport.ts";

it("does not take control of the browser's mounted virtual rows or their scroll", async () => {
  const pane = document.createElement("openclaw-chat-pane");
  const thread = document.createElement("div");
  thread.className = "chat-thread";
  thread.style.cssText = "width:800px;height:300px;overflow:auto;overflow-anchor:none";
  const inner = document.createElement("div");
  inner.className = "chat-thread-inner chat-thread-inner--virtual";
  for (let index = 0; index < 18; index++) {
    const row = document.createElement("div");
    row.className = "chat-virtual-row";
    row.style.height = "100px";
    row.textContent = `Synthetic row ${index}`;
    inner.append(row);
  }
  thread.append(inner);
  pane.append(thread);
  document.body.append(pane);
  const viewport = createChatViewport();
  try {
    thread.scrollTop = 450;
    viewport.install();
    expect(viewport.inspect()).toEqual([{ native: true, observed: 0, mountedRows: 18 }]);
    const rows = [...inner.children];
    expect(
      viewport.preserve(pane, () => {
        thread.scrollTop = 725;
        return "retained";
      }),
    ).toBe("retained");
    viewport.restore(viewport.capture(pane));
    viewport.follow(pane);
    thread.style.width = "400px";
    window.dispatchEvent(new Event("resize"));
    viewport.sync(pane);
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    });
    expect(thread.scrollTop).toBe(725);
    expect([...inner.children]).toEqual(rows);
    expect(inner.querySelectorAll(`[${OFFSCREEN_ATTR}]`)).toHaveLength(0);
    expect(viewport.inspect()).toEqual([{ native: true, observed: 0, mountedRows: 18 }]);
  } finally {
    viewport.dispose();
    pane.remove();
  }
});

it("the published boot bridge discovers late-mounted virtual rows when legacy install runs again", async () => {
  const target: Record<string, unknown> = {};
  const viewport = installChatViewport(target)!;
  const bridge = target["__pinkieChatViewport"] as ChatViewportApi;
  const pane = document.createElement("openclaw-chat-pane");
  const thread = document.createElement("div");
  thread.className = "chat-thread";
  thread.style.cssText = "width:800px;height:300px;overflow:auto;overflow-anchor:none";
  const inner = document.createElement("div");
  inner.className = "chat-thread-inner chat-thread-inner--virtual";
  const rows = Array.from({ length: 18 }, (_, index) => {
    const row = document.createElement("div");
    row.className = "chat-virtual-row";
    row.style.height = "100px";
    row.textContent = `Late synthetic row ${index}`;
    return row;
  });
  try {
    expect(bridge.inspect()).toEqual([]);
    inner.append(...rows);
    thread.append(inner);
    pane.append(thread);
    document.body.append(pane);
    thread.scrollTop = 450;
    // The deferred legacy injection calls install when this compatibility
    // bridge already owns the page. Its repeated call must not create a
    // second scroll/observer owner or misclassify the newly mounted rows.
    bridge.install();
    bridge.install();
    expect(bridge.inspect()).toEqual([{ native: true, observed: 0, mountedRows: 18 }]);
    expect(bridge.capture(pane)).toEqual({ native: true });
    expect(
      bridge.preserve(pane, () => {
        thread.scrollTop = 725;
        return "retained";
      }),
    ).toBe("retained");
    bridge.restore(bridge.capture(pane));
    bridge.follow(pane);
    thread.style.width = "400px";
    window.dispatchEvent(new Event("resize"));
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    });
    expect(thread.scrollTop).toBe(725);
    expect([...inner.children]).toEqual(rows);
    expect(inner.querySelectorAll(`[${OFFSCREEN_ATTR}]`)).toHaveLength(0);
    expect(bridge.inspect()).toEqual([{ native: true, observed: 0, mountedRows: 18 }]);
    pane.remove();
    expect(bridge.inspect()).toEqual([]);
  } finally {
    viewport.dispose();
    pane.remove();
  }
});
