/* @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import "./metre-pin-bar.ts";
import type { MetrePinBar } from "./metre-pin-bar.ts";
import type { PinnedItem } from "./pin-bar-store.ts";

async function mountPinBar(
  items: readonly PinnedItem[] = [],
  callbacks: {
    onJump?: (turnId: string, sequence: number) => void;
    onUnpin?: (turnId: string, sequence: number) => void;
  } = {},
): Promise<MetrePinBar> {
  const el = document.createElement("metre-pin-bar") as MetrePinBar;
  el.items = items;
  if (callbacks.onJump) {
    el.onJump = callbacks.onJump;
  }
  if (callbacks.onUnpin) {
    el.onUnpin = callbacks.onUnpin;
  }
  document.body.append(el);
  await el.updateComplete;
  return el;
}

describe("metre-pin-bar", () => {
  afterEach(() => {
    document.body.replaceChildren();
  });

  it("renders the Chinese empty-state message when no items are pinned", async () => {
    const el = await mountPinBar([]);
    const root = el.shadowRoot!;
    expect(root.querySelector("ul")).toBeNull();
    expect(root.querySelector(".empty")?.textContent?.trim()).toBe("还没有置顶消息");
  });

  it("renders pinned items in order with full preview titles and invokes onJump / onUnpin with exact coordinates", async () => {
    const onJump = vi.fn();
    const onUnpin = vi.fn();
    const items: PinnedItem[] = [
      { turnId: "turn-1", sequence: 3, pinnedAt: 100, preview: "第一条重要结论" },
      { turnId: "turn-2", sequence: 8, pinnedAt: 200, preview: "第二条需要复核的改动" },
    ];
    const el = await mountPinBar(items, { onJump, onUnpin });
    const root = el.shadowRoot!;

    const rows = Array.from(root.querySelectorAll("li"));
    expect(rows).toHaveLength(2);
    const firstJump = rows[0]!.querySelector<HTMLButtonElement>("button.jump")!;
    const secondUnpin = rows[1]!.querySelector<HTMLButtonElement>("button.unpin")!;

    expect(firstJump.textContent?.trim()).toBe("第一条重要结论");
    expect(firstJump.title).toBe("第一条重要结论");
    expect(secondUnpin.getAttribute("aria-label")).toBe("取消置顶");

    firstJump.click();
    expect(onJump).toHaveBeenCalledTimes(1);
    expect(onJump).toHaveBeenCalledWith("turn-1", 3);

    secondUnpin.click();
    expect(onUnpin).toHaveBeenCalledTimes(1);
    expect(onUnpin).toHaveBeenCalledWith("turn-2", 8);
  });

  it("re-renders back to empty state when items are cleared and tolerates default no-op handlers", async () => {
    const el = await mountPinBar([
      { turnId: "turn-a", sequence: 1, pinnedAt: 50, preview: "临时置顶" },
    ]);
    const root = el.shadowRoot!;
    expect(() => root.querySelector<HTMLButtonElement>("button.jump")!.click()).not.toThrow();
    expect(() => root.querySelector<HTMLButtonElement>("button.unpin")!.click()).not.toThrow();

    el.items = [];
    await el.updateComplete;
    expect(root.querySelector(".empty")?.textContent?.trim()).toBe("还没有置顶消息");
  });
});
