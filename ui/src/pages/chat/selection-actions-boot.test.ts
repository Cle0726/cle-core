/* @vitest-environment jsdom */

// K6-15 selection-actions boot: TDD contract for the app-level registry that
// replaces the injection's global without adding a window.__* global.
import { describe, expect, it, vi } from "vitest";
import { installSelectionActions } from "./selection-actions-boot.ts";

describe("installSelectionActions", () => {
  it("installs a native registry on target.Pinkie.selectionActions", () => {
    const target: Record<string, unknown> = {};
    const registry = installSelectionActions(target);
    expect(registry).not.toBeNull();
    const pinkie = target.Pinkie as Record<string, unknown>;
    expect(pinkie.selectionActions).toBe(registry);
    expect(typeof (registry as { register: unknown }).register).toBe("function");
  });

  it("does not overwrite an existing window.Pinkie namespace keys", () => {
    const target: Record<string, unknown> = { Pinkie: { runState: { a: 1 } } };
    installSelectionActions(target);
    const pinkie = target.Pinkie as Record<string, unknown>;
    expect(pinkie.runState).toEqual({ a: 1 });
  });

  it("does not overwrite an existing foreign selectionActions registry", () => {
    const existing = { register: () => {} };
    const target: Record<string, unknown> = { Pinkie: { selectionActions: existing } };
    const registry = installSelectionActions(target);
    expect(registry).toBeNull();
    expect((target.Pinkie as Record<string, unknown>).selectionActions).toBe(existing);
  });

  it("emits one selection-ready event after the first registration", () => {
    const target: Record<string, unknown> = {};
    const listener = vi.fn();
    const originalWindow = globalThis.window;
    const registry = installSelectionActions(target, { dispatch: listener });
    expect(registry).not.toBeNull();
    registry!.register("ask", {
      id: "ask",
      order: 0,
      when: () => true,
      create: () => document.createElement("button"),
      run: () => {},
    });
    registry!.register("note", {
      id: "note",
      order: 1,
      when: () => true,
      create: () => document.createElement("button"),
      run: () => {},
    });
    expect(listener).toHaveBeenCalledTimes(1);
    expect((listener.mock.calls[0][0] as Event).type).toBe("pinkie:selection-ready");
    expect(globalThis.window).toBe(originalWindow);
  });

  it("adds no window.__* globals to the target", () => {
    const target: Record<string, unknown> = {};
    installSelectionActions(target);
    expect(Object.keys(target).filter((key) => key.startsWith("__"))).toEqual([]);
  });
});
