import { describe, expect, it } from "vitest";
import {
  CHAT_MIN,
  PANEL_MAX_ABSOLUTE,
  PANEL_MIN,
  SPLIT_BREAKPOINT,
  applyDragDelta,
  clampPanelWidth,
  computeSplitLayout,
  defaultPanelWidth,
  isOverlayClearOfTopbar,
  readSavedPanelWidth,
  writeSavedPanelWidth,
} from "./pane-split-store.ts";

class FakeStorage implements Storage {
  private readonly data = new Map<string, string>();
  get length(): number {
    return this.data.size;
  }
  clear(): void {
    this.data.clear();
  }
  getItem(key: string): string | null {
    return this.data.has(key) ? (this.data.get(key) as string) : null;
  }
  key(index: number): string | null {
    return [...this.data.keys()][index] ?? null;
  }
  removeItem(key: string): void {
    this.data.delete(key);
  }
  setItem(key: string, value: string): void {
    this.data.set(key, value);
  }
}

class ThrowingStorage implements Storage {
  readonly length = 0;
  clear(): void {}
  getItem(): string | null {
    throw new Error("blocked");
  }
  key(): string | null {
    return null;
  }
  removeItem(): void {}
  setItem(): void {
    throw new Error("quota exceeded");
  }
}

describe("computeSplitLayout", () => {
  it("docks at the default ratio when no width was saved", () => {
    const layout = computeSplitLayout(1440, null);
    expect(layout.mode).toBe("dock");
    expect(layout.panelWidth).toBe(Math.round(1440 * 0.42));
  });

  it("docks at the saved width when room allows it", () => {
    const layout = computeSplitLayout(1440, 500);
    expect(layout).toEqual({ mode: "dock", panelWidth: 500 });
  });

  it("switches to overlay below the breakpoint", () => {
    const layout = computeSplitLayout(SPLIT_BREAKPOINT - 1, 500);
    expect(layout.mode).toBe("overlay");
  });

  it("docks exactly at the breakpoint (inclusive boundary)", () => {
    const layout = computeSplitLayout(SPLIT_BREAKPOINT, 500);
    expect(layout.mode).toBe("dock");
  });

  it("overlay width fills the room but never drops below PANEL_MIN", () => {
    expect(computeSplitLayout(300, null).panelWidth).toBe(PANEL_MIN);
    expect(computeSplitLayout(600, null).panelWidth).toBe(600);
  });
});

describe("clampPanelWidth", () => {
  it("never lets the panel shrink below PANEL_MIN", () => {
    expect(clampPanelWidth(1000, 100)).toBe(PANEL_MIN);
  });

  it("never lets the chat column shrink below CHAT_MIN", () => {
    const room = 1000;
    const width = clampPanelWidth(room, 999);
    expect(room - width).toBeGreaterThanOrEqual(CHAT_MIN);
  });

  it("never exceeds the absolute panel cap even in very wide rooms", () => {
    expect(clampPanelWidth(3000, 2000)).toBe(PANEL_MAX_ABSOLUTE);
  });

  it("passes through a desired width that already satisfies both minimums", () => {
    expect(clampPanelWidth(1440, 600)).toBe(600);
  });
});

describe("applyDragDelta", () => {
  it("dragging the handle left (negative delta) grows the panel", () => {
    expect(applyDragDelta(1440, 500, -50)).toBe(550);
  });

  it("dragging the handle right (positive delta) shrinks the panel", () => {
    expect(applyDragDelta(1440, 500, 50)).toBe(450);
  });

  it("clamps the result during the drag, not just at drag end", () => {
    expect(applyDragDelta(1000, 500, 5000)).toBe(PANEL_MIN);
  });
});

describe("defaultPanelWidth", () => {
  it("matches computeSplitLayout's unsaved default", () => {
    expect(defaultPanelWidth(1440)).toBe(computeSplitLayout(1440, null).panelWidth);
  });
});

describe("saved width persistence", () => {
  it("round-trips through storage", () => {
    const storage = new FakeStorage();
    writeSavedPanelWidth(storage, 611.6);
    expect(readSavedPanelWidth(storage)).toBe(612);
  });

  it("returns null when nothing was saved yet", () => {
    expect(readSavedPanelWidth(new FakeStorage())).toBeNull();
  });

  it("returns null for malformed stored values instead of throwing", () => {
    const storage = new FakeStorage();
    storage.setItem("pk.metre.board.width", "not-a-number");
    expect(readSavedPanelWidth(storage)).toBeNull();
  });

  it("restores the default split when a saved width has a numeric prefix only", () => {
    const storage = new FakeStorage();
    storage.setItem("pk.metre.board.width", "900px!");
    expect(computeSplitLayout(1600, readSavedPanelWidth(storage))).toEqual(
      computeSplitLayout(1600, null),
    );
  });

  it("returns null when storage is unavailable", () => {
    expect(readSavedPanelWidth(null)).toBeNull();
  });

  it("read never throws even when storage access itself throws", () => {
    expect(() => readSavedPanelWidth(new ThrowingStorage())).not.toThrow();
    expect(readSavedPanelWidth(new ThrowingStorage())).toBeNull();
  });

  it("write never throws even when storage access itself throws", () => {
    expect(() => writeSavedPanelWidth(new ThrowingStorage(), 500)).not.toThrow();
  });

  it("write is a no-op when storage is unavailable", () => {
    expect(() => writeSavedPanelWidth(null, 500)).not.toThrow();
  });
});

describe("isOverlayClearOfTopbar (#834 geometry guard)", () => {
  it("is clear when the overlay inset matches the topbar height", () => {
    expect(isOverlayClearOfTopbar(56, 56)).toBe(true);
  });

  it("is clear when the overlay sits below the topbar", () => {
    expect(isOverlayClearOfTopbar(56, 80)).toBe(true);
  });

  it("is NOT clear when the overlay would cover part of the topbar", () => {
    expect(isOverlayClearOfTopbar(56, 40)).toBe(false);
  });
});
