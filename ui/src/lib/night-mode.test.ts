/* @vitest-environment jsdom */

// K6-17 night: TDD contract for the pure appearance resolver from
// laolao-night.js (super-pinkie main, 67 lines).
import { describe, expect, it } from "vitest";
import { resolveNight, readSavedThemeMode, NIGHT_SETTINGS_PREFIX } from "./night-mode.ts";

describe("NIGHT_SETTINGS_PREFIX", () => {
  it("matches the settings storage prefix", () => {
    expect(NIGHT_SETTINGS_PREFIX).toBe("openclaw.control.settings.v1");
  });
});

describe("readSavedThemeMode", () => {
  it("returns the first valid themeMode across candidate keys", () => {
    const keys = ["k1", "k2", "k3"];
    const get = (key: string) => (key === "k2" ? JSON.stringify({ themeMode: "light" }) : null);
    expect(readSavedThemeMode(keys, get)).toBe("light");
  });

  it("ignores invalid modes and malformed JSON", () => {
    const get = (key: string) => {
      if (key === "k1") {
        return JSON.stringify({ themeMode: "purple" });
      }
      if (key === "k2") {
        return "not-json";
      }
      if (key === "k3") {
        return JSON.stringify({ themeMode: "system" });
      }
      return null;
    };
    expect(readSavedThemeMode(["k1", "k2", "k3"], get)).toBe("system");
  });

  it("falls back to dark (factory default) when nothing is saved", () => {
    expect(readSavedThemeMode(["k1", "k2"], () => null)).toBe("dark");
  });

  it("skips null/empty candidate keys", () => {
    const get = (key: string) => (key === "good" ? JSON.stringify({ themeMode: "light" }) : null);
    expect(readSavedThemeMode([null, "", "good"], get)).toBe("light");
  });
});

describe("resolveNight", () => {
  it("prefers the native data-theme-mode attribute", () => {
    expect(resolveNight({ nativeMode: "dark", savedMode: "light", systemDark: false })).toBe(true);
    expect(resolveNight({ nativeMode: "light", savedMode: "dark", systemDark: true })).toBe(false);
  });

  it("uses saved dark/light when native mode is system/absent", () => {
    expect(resolveNight({ nativeMode: null, savedMode: "dark", systemDark: false })).toBe(true);
    expect(resolveNight({ nativeMode: "system", savedMode: "light", systemDark: true })).toBe(
      false,
    );
  });

  it("follows the system preference when saved mode is system", () => {
    expect(resolveNight({ nativeMode: null, savedMode: "system", systemDark: true })).toBe(true);
    expect(resolveNight({ nativeMode: null, savedMode: "system", systemDark: false })).toBe(false);
  });
});
