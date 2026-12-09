/** Tests structural invariants of the static tool display config registry. */
import { describe, expect, it } from "vitest";
import { TOOL_DISPLAY_CONFIG } from "./tool-display-config.js";

describe("TOOL_DISPLAY_CONFIG", () => {
  it("declares a positive integer version", () => {
    expect(Number.isInteger(TOOL_DISPLAY_CONFIG.version)).toBe(true);
    expect(TOOL_DISPLAY_CONFIG.version).toBeGreaterThan(0);
  });

  it("has a fallback with an emoji and unique non-empty detail keys", () => {
    const { fallback } = TOOL_DISPLAY_CONFIG;
    expect(fallback.emoji).toBeTruthy();
    const keys = fallback.detailKeys ?? [];
    expect(keys.length).toBeGreaterThan(0);
    expect(new Set(keys).size).toBe(keys.length);
    for (const key of keys) {
      expect(key.trim()).toBe(key);
      expect(key.length).toBeGreaterThan(0);
    }
  });

  it("registers the core tools with titles and emoji", () => {
    for (const name of ["bash", "process", "read"]) {
      const spec = TOOL_DISPLAY_CONFIG.tools[name];
      expect(spec, name).toBeDefined();
      expect(spec?.title, name).toBeTruthy();
      expect(spec?.emoji, name).toBeTruthy();
    }
    expect(TOOL_DISPLAY_CONFIG.tools.bash?.detailKeys).toEqual(["command"]);
    expect(TOOL_DISPLAY_CONFIG.tools.read?.detailKeys).toEqual(["path"]);
  });

  it("uses lowercase, trimmed tool ids", () => {
    for (const name of Object.keys(TOOL_DISPLAY_CONFIG.tools)) {
      expect(name, name).toBe(name.trim().toLowerCase());
      expect(name.length).toBeGreaterThan(0);
    }
  });

  it("keeps every tool spec well-formed", () => {
    for (const [name, spec] of Object.entries(TOOL_DISPLAY_CONFIG.tools)) {
      if (spec.title !== undefined) {
        expect(spec.title.trim(), name).not.toBe("");
      }
      const keys = spec.detailKeys ?? [];
      expect(new Set(keys).size, `${name} detailKeys unique`).toBe(keys.length);
      for (const [action, actionSpec] of Object.entries(spec.actions ?? {})) {
        expect(action.trim(), `${name}.${action}`).not.toBe("");
        const actionKeys = actionSpec.detailKeys ?? [];
        expect(new Set(actionKeys).size, `${name}.${action} detailKeys unique`).toBe(
          actionKeys.length,
        );
      }
    }
  });
});
