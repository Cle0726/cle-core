import { describe, expect, it } from "vitest";
import { ParentReturnGuard } from "./parent-return-guard.js";

describe("ParentReturnGuard", () => {
  it("returns null for a parent that was never recorded", () => {
    const guard = new ParentReturnGuard();
    expect(guard.peek("root")).toBeNull();
  });

  it("recalls the exact anchor recorded for a parent", () => {
    const guard = new ParentReturnGuard();
    guard.record("root", { scrollTop: 240, focusKey: "turn-12" });
    expect(guard.peek("root")).toEqual({ scrollTop: 240, focusKey: "turn-12" });
  });

  it("keeps returning the same anchor across repeated peeks (does not consume it)", () => {
    const guard = new ParentReturnGuard();
    guard.record("root", { scrollTop: 10, focusKey: null });
    guard.peek("root");
    expect(guard.peek("root")).toEqual({ scrollTop: 10, focusKey: null });
  });

  it("overwrites a previous anchor for the same parent with the latest one", () => {
    const guard = new ParentReturnGuard();
    guard.record("root", { scrollTop: 10, focusKey: null });
    guard.record("root", { scrollTop: 90, focusKey: "turn-3" });
    expect(guard.peek("root")).toEqual({ scrollTop: 90, focusKey: "turn-3" });
  });

  it("tracks anchors for distinct parents independently", () => {
    const guard = new ParentReturnGuard();
    guard.record("root-a", { scrollTop: 10, focusKey: null });
    guard.record("root-b", { scrollTop: 20, focusKey: null });
    expect(guard.peek("root-a")?.scrollTop).toBe(10);
    expect(guard.peek("root-b")?.scrollTop).toBe(20);
  });

  it("clear() drops the anchor for one parent only", () => {
    const guard = new ParentReturnGuard();
    guard.record("root-a", { scrollTop: 10, focusKey: null });
    guard.record("root-b", { scrollTop: 20, focusKey: null });
    guard.clear("root-a");
    expect(guard.peek("root-a")).toBeNull();
    expect(guard.peek("root-b")?.scrollTop).toBe(20);
  });

  it("clearAll() drops every recorded anchor", () => {
    const guard = new ParentReturnGuard();
    guard.record("root-a", { scrollTop: 10, focusKey: null });
    guard.record("root-b", { scrollTop: 20, focusKey: null });
    guard.clearAll();
    expect(guard.peek("root-a")).toBeNull();
    expect(guard.peek("root-b")).toBeNull();
  });
});
