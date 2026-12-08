import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createMetreBoardHost,
  METRE_BOARD_CLOSED_EVENT,
  METRE_BOARD_OPEN_EVENT,
} from "./metre-board-host.ts";

describe("metre board host", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    document.documentElement.removeAttribute("data-metre-board");
  });

  it("toggles open/closed, flags the root and emits events", () => {
    const host = createMetreBoardHost();
    const open = vi.fn();
    const closed = vi.fn();
    window.addEventListener(METRE_BOARD_OPEN_EVENT, open);
    window.addEventListener(METRE_BOARD_CLOSED_EVENT, closed);
    expect(host.isOpen).toBe(false);
    host.toggle("all");
    expect(host.isOpen).toBe(true);
    expect(document.documentElement.getAttribute("data-metre-board")).toBe("overlay");
    expect(open).toHaveBeenCalledTimes(1);
    host.toggle("all");
    expect(host.isOpen).toBe(false);
    expect(document.documentElement.hasAttribute("data-metre-board")).toBe(false);
    expect(closed).toHaveBeenCalledTimes(1);
    window.removeEventListener(METRE_BOARD_OPEN_EVENT, open);
    window.removeEventListener(METRE_BOARD_CLOSED_EVENT, closed);
    host.dispose();
  });

  it("fills the named slot and keeps scroll place", () => {
    const host = createMetreBoardHost();
    host.toggle("all");
    const node = document.createElement("div");
    host.keepPlace(() => host.fill("all", node));
    expect(document.querySelector('.pk-metre-board [data-slot="all"]')?.firstChild).toBe(node);
    host.dispose();
    expect(document.querySelector(".pk-metre-board")).toBeNull();
  });
});
