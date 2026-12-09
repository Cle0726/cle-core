// Pure-function tests for the sidebar's Cmd/Ctrl+N new-session shortcut guard
// (K6-26, laolao-sidebar.js: isNewSessionShortcut). Written red-first. The
// original reads a real KeyboardEvent and does an editor-DOM closest() check;
// this module takes the same fields as plain data plus a caller-computed
// `insideEditor` flag, so there is no DOM/window global here.

import { describe, expect, it } from "vitest";
import {
  isNewSessionShortcutEvent,
  type ShortcutEventInput,
} from "./sidebar-new-session-shortcut.ts";

function event(overrides: Partial<ShortcutEventInput> = {}): ShortcutEventInput {
  return {
    key: "n",
    metaKey: false,
    ctrlKey: true,
    altKey: false,
    shiftKey: false,
    repeat: false,
    defaultPrevented: false,
    insideEditor: false,
    ...overrides,
  };
}

describe("isNewSessionShortcutEvent", () => {
  it("recognizes Ctrl+N (or Cmd+N) as the shortcut", () => {
    expect(isNewSessionShortcutEvent(event({ ctrlKey: true, metaKey: false }))).toBe(true);
    expect(isNewSessionShortcutEvent(event({ ctrlKey: false, metaKey: true }))).toBe(true);
  });

  it("is case-insensitive on the key", () => {
    expect(isNewSessionShortcutEvent(event({ key: "N" }))).toBe(true);
  });

  it("requires exactly one of ctrl/meta, with no alt or shift", () => {
    expect(isNewSessionShortcutEvent(event({ altKey: true }))).toBe(false);
    expect(isNewSessionShortcutEvent(event({ shiftKey: true }))).toBe(false);
    expect(isNewSessionShortcutEvent(event({ ctrlKey: false, metaKey: false }))).toBe(false);
  });

  it("ignores a repeated key-down or an already-handled event", () => {
    expect(isNewSessionShortcutEvent(event({ repeat: true }))).toBe(false);
    expect(isNewSessionShortcutEvent(event({ defaultPrevented: true }))).toBe(false);
  });

  it("rejects a different key entirely", () => {
    expect(isNewSessionShortcutEvent(event({ key: "m" }))).toBe(false);
  });

  it("defers to the editor when the caret is inside one (Monaco/CodeMirror/workbench)", () => {
    expect(isNewSessionShortcutEvent(event({ insideEditor: true }))).toBe(false);
  });
});
