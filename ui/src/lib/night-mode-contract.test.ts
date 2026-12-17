// @vitest-environment node
// K6-17 (#118, #401): synthetic candidates and flags only, without the boot bridge.
import { describe, expect, it } from "vitest";
import { readSavedThemeMode, resolveNight } from "./night-mode.ts";

describe("readSavedThemeMode candidate priority", () => {
  it("skips absent keys and stops at the first valid mode even when another is valid", () => {
    for (const [first, later] of [
      ["light", "dark"],
      ["dark", "system"],
      ["system", "light"],
    ] as const) {
      const reads: string[] = [];
      const mode = readSavedThemeMode([null, "", undefined, "first", "later"], (key) => {
        reads.push(key);
        return JSON.stringify({ themeMode: key === "first" ? first : later });
      });
      expect(mode).toBe(first);
      expect(reads).toStrictEqual(["first"]);
    }
  });

  it("continues past unreadable and non-string modes before using the factory default", () => {
    const entries = new Map([
      ["array", '{"themeMode":["dark"]}'],
      ["invalid", '{"themeMode":"LIGHT"}'],
      ["valid", '{"themeMode":"light"}'],
    ]);
    const read = (key: string) => {
      if (key === "unavailable") {
        throw new Error("Synthetic read failure");
      }
      return entries.get(key) ?? null;
    };
    const skipped = ["unavailable", "array", "invalid"];
    expect(readSavedThemeMode([...skipped, "valid"], read)).toBe("light");
    expect(readSavedThemeMode(skipped, read)).toBe("dark");
  });
});

describe("resolveNight mode priority", () => {
  it("gives explicit native dark and light priority over every saved and system value", () => {
    for (const savedMode of ["light", "dark", "system"] as const) {
      for (const systemDark of [false, true]) {
        expect(resolveNight({ nativeMode: "dark", savedMode, systemDark })).toBe(true);
        expect(resolveNight({ nativeMode: "light", savedMode, systemDark })).toBe(false);
      }
    }
  });

  it("uses the saved mode for system, absent or unknown native values", () => {
    for (const nativeMode of ["system", null, undefined, "sepia"]) {
      for (const systemDark of [false, true]) {
        expect(resolveNight({ nativeMode, savedMode: "light", systemDark })).toBe(false);
        expect(resolveNight({ nativeMode, savedMode: "dark", systemDark })).toBe(true);
        expect(resolveNight({ nativeMode, savedMode: "system", systemDark })).toBe(systemDark);
      }
    }
  });
});
