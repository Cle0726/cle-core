// Bundled hooks dir tests cover the env override and fallback resolution.
import { afterEach, describe, expect, it } from "vitest";
import { resolveBundledHooksDir } from "./bundled-dir.js";

const ENV_KEY = "OPENCLAW_BUNDLED_HOOKS_DIR";

describe("resolveBundledHooksDir", () => {
  const original = process.env[ENV_KEY];

  afterEach(() => {
    if (original === undefined) {
      delete process.env[ENV_KEY];
    } else {
      process.env[ENV_KEY] = original;
    }
  });

  it("prefers the env override and trims it", () => {
    process.env[ENV_KEY] = "  /custom/hooks  ";
    expect(resolveBundledHooksDir()).toBe("/custom/hooks");
  });

  it("ignores a blank override and falls back to a discovered dir", () => {
    process.env[ENV_KEY] = "   ";
    const dir = resolveBundledHooksDir();
    expect(dir === undefined || typeof dir === "string").toBe(true);
    expect(dir).not.toBe("   ");
  });

  it("resolves the source bundled dir in a dev checkout", () => {
    delete process.env[ENV_KEY];
    const dir = resolveBundledHooksDir();
    expect(dir).toBeDefined();
    expect(dir?.endsWith("bundled")).toBe(true);
  });
});
