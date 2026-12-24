import { expect, it } from "vitest";
import { createChatViewport, OFFSCREEN_ATTR } from "./chat-viewport.ts";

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
