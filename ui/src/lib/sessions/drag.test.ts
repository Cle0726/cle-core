// Control UI tests cover session drag-and-drop data helpers.
import { describe, expect, it } from "vitest";
import {
  readSessionDragData,
  SESSION_DRAG_MIME,
  sessionDragActive,
  writeSessionDragData,
} from "./drag.ts";

function fakeTransfer(initial: Record<string, string> = {}) {
  const store = new Map(Object.entries(initial));
  return {
    effectAllowed: "none",
    setData: (type: string, value: string) => void store.set(type, value),
    getData: (type: string) => store.get(type) ?? "",
    get types() {
      return [...store.keys()];
    },
  } as unknown as DataTransfer;
}

describe("session drag data", () => {
  it("writes the private MIME, a text fallback and copy effect", () => {
    const dt = fakeTransfer();
    writeSessionDragData(dt, "agent:a:main");
    expect(dt.getData(SESSION_DRAG_MIME)).toBe("agent:a:main");
    expect(dt.getData("text/plain")).toBe("agent:a:main");
    expect(dt.effectAllowed).toBe("copy");
  });

  it("reads a trimmed key and returns null when missing or blank", () => {
    expect(readSessionDragData(fakeTransfer({ [SESSION_DRAG_MIME]: "  k  " }))).toBe("k");
    expect(readSessionDragData(fakeTransfer({ [SESSION_DRAG_MIME]: "  " }))).toBeNull();
    expect(readSessionDragData(fakeTransfer({ "text/plain": "k" }))).toBeNull();
    expect(readSessionDragData(null)).toBeNull();
  });

  it("detects an active session drag only via the private MIME", () => {
    expect(sessionDragActive(fakeTransfer({ [SESSION_DRAG_MIME]: "k" }))).toBe(true);
    expect(sessionDragActive(fakeTransfer({ "text/plain": "k" }))).toBe(false);
    expect(sessionDragActive(null)).toBe(false);
  });
});
