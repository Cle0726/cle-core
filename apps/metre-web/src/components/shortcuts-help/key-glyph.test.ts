import { describe, expect, it } from "vitest";
import {
  detectShortcutPlatform,
  formatShortcutKey,
  formatShortcutKeys,
} from "./key-glyph.js";

describe("detectShortcutPlatform", () => {
  it("detects mac from a platform string", () => {
    expect(detectShortcutPlatform("MacIntel")).toBe("mac");
  });

  it("detects mac from a user-agent string, case-insensitively", () => {
    expect(detectShortcutPlatform("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)")).toBe("mac");
  });

  it.each(["iPad", "iPhone", "iPod"])("uses the same glyphs for %s and its user agent", (name) => {
    const platform = detectShortcutPlatform(name);
    const userAgent = detectShortcutPlatform("Mozilla/5.0 (" + name + "; CPU OS like Mac OS X)");
    expect(platform).toBe("mac");
    expect(platform).toBe(userAgent);
  });

  it.each(["Android", "Linux armv8l", "Windows Phone"])("keeps Ctrl for %s", (name) => {
    expect(detectShortcutPlatform(name)).toBe("other");
  });

  it("falls back to 'other' for Windows", () => {
    expect(detectShortcutPlatform("Win32")).toBe("other");
  });

  it("falls back to 'other' for Linux", () => {
    expect(detectShortcutPlatform("Linux x86_64")).toBe("other");
  });

  it("falls back to 'other' for an empty string", () => {
    expect(detectShortcutPlatform("")).toBe("other");
  });
});

describe("formatShortcutKey", () => {
  it("maps Ctrl/Cmd to ⌘ on mac", () => {
    expect(formatShortcutKey("Ctrl/Cmd", "mac")).toBe("⌘");
  });

  it("maps Ctrl/Cmd to Ctrl on other platforms", () => {
    expect(formatShortcutKey("Ctrl/Cmd", "other")).toBe("Ctrl");
  });

  it("maps bare Ctrl to ⌃ on mac", () => {
    expect(formatShortcutKey("Ctrl", "mac")).toBe("⌃");
  });

  it("leaves bare Ctrl unchanged on other platforms", () => {
    expect(formatShortcutKey("Ctrl", "other")).toBe("Ctrl");
  });

  it("maps Alt to ⌥ on mac", () => {
    expect(formatShortcutKey("Alt", "mac")).toBe("⌥");
  });

  it("maps Shift to ⇧ on mac", () => {
    expect(formatShortcutKey("Shift", "mac")).toBe("⇧");
  });

  it("passes plain letters through unchanged on both platforms", () => {
    expect(formatShortcutKey("K", "mac")).toBe("K");
    expect(formatShortcutKey("K", "other")).toBe("K");
  });

  it("passes multi-character tokens like '1..9' through unchanged", () => {
    expect(formatShortcutKey("1..9", "mac")).toBe("1..9");
    expect(formatShortcutKey("1..9", "other")).toBe("1..9");
  });

  it("passes Enter and Esc through unchanged on both platforms", () => {
    expect(formatShortcutKey("Enter", "mac")).toBe("Enter");
    expect(formatShortcutKey("Esc", "other")).toBe("Esc");
  });
});

describe("formatShortcutKeys", () => {
  it("maps every key in a combination, preserving order", () => {
    expect(formatShortcutKeys(["Ctrl/Cmd", "Shift", "K"], "mac")).toEqual([
      "⌘",
      "⇧",
      "K",
    ]);
  });

  it("maps the same combination differently on other platforms", () => {
    expect(formatShortcutKeys(["Ctrl/Cmd", "Shift", "K"], "other")).toEqual([
      "Ctrl",
      "Shift",
      "K",
    ]);
  });

  it("returns an empty list for an empty combination", () => {
    expect(formatShortcutKeys([], "mac")).toEqual([]);
  });
});
