import { describe, expect, it, vi } from "vitest";
import type { ShortcutKeyEvent } from "../../a11y/shortcut-router.js";
import {
  createWorkbenchShortcutGuard,
  type WorkbenchShortcutGuardDeps,
} from "./workbench-shortcut-guard.js";

function key(partial: Partial<ShortcutKeyEvent> & { key: string }): ShortcutKeyEvent {
  return {
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    isComposing: false,
    ...partial,
  };
}

function makeDeps(overrides: Partial<WorkbenchShortcutGuardDeps> = {}): WorkbenchShortcutGuardDeps {
  return {
    isWorkbenchFocused: () => true,
    allowCommandPaletteFromWorkbench: () => false,
    handleEscape: vi.fn(),
    handleSubmit: vi.fn(),
    toggleOwnSidePanel: vi.fn(),
    ...overrides,
  };
}

describe("createWorkbenchShortcutGuard", () => {
  it("is active exactly when isWorkbenchFocused says so", () => {
    const deps = makeDeps({ isWorkbenchFocused: () => false });
    const guard = createWorkbenchShortcutGuard(deps);
    expect(guard.id).toBe("workbench");
    expect(guard.isActive()).toBe(false);
  });

  it("claims escape and delegates to handleEscape", () => {
    const deps = makeDeps();
    const guard = createWorkbenchShortcutGuard(deps);
    expect(guard.handle("escape", key({ key: "Escape" }))).toBe(true);
    expect(deps.handleEscape).toHaveBeenCalledTimes(1);
  });

  it("claims submit and delegates to handleSubmit", () => {
    const deps = makeDeps();
    const guard = createWorkbenchShortcutGuard(deps);
    expect(guard.handle("submit", key({ key: "Enter" }))).toBe(true);
    expect(deps.handleSubmit).toHaveBeenCalledTimes(1);
  });

  it("always claims shortcut-help as typed input, never the cheat sheet", () => {
    const deps = makeDeps();
    const guard = createWorkbenchShortcutGuard(deps);
    expect(guard.handle("shortcut-help", key({ key: "?" }))).toBe(true);
  });

  it("claims toggle-sidebar and toggles only its own side panel", () => {
    const deps = makeDeps();
    const guard = createWorkbenchShortcutGuard(deps);
    expect(guard.handle("toggle-sidebar", key({ key: "b", ctrlKey: true }))).toBe(true);
    expect(deps.toggleOwnSidePanel).toHaveBeenCalledTimes(1);
  });

  it("claims command-palette only when the focus policy allows it", () => {
    const allowing = createWorkbenchShortcutGuard(
      makeDeps({ allowCommandPaletteFromWorkbench: () => true }),
    );
    expect(allowing.handle("command-palette", key({ key: "k", ctrlKey: true }))).toBe(true);

    const refusing = createWorkbenchShortcutGuard(
      makeDeps({ allowCommandPaletteFromWorkbench: () => false }),
    );
    expect(refusing.handle("command-palette", key({ key: "k", ctrlKey: true }))).toBe(false);
  });

  it("never claims jump-session, letting digit keys reach the workspace layer", () => {
    const deps = makeDeps();
    const guard = createWorkbenchShortcutGuard(deps);
    expect(guard.handle("jump-session", key({ key: "5", ctrlKey: true }))).toBe(false);
  });

  it("does not claim new-session or cycle-session", () => {
    const deps = makeDeps();
    const guard = createWorkbenchShortcutGuard(deps);
    expect(guard.handle("new-session", key({ key: "n", ctrlKey: true }))).toBe(false);
    expect(guard.handle("cycle-session", key({ key: "Tab", ctrlKey: true }))).toBe(false);
  });

  it("does not claim 'none'", () => {
    const deps = makeDeps();
    const guard = createWorkbenchShortcutGuard(deps);
    expect(guard.handle("none", key({ key: "a" }))).toBe(false);
  });
});
