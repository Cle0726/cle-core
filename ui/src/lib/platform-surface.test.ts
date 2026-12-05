/* @vitest-environment jsdom */

// K6-17 platform-surface: TDD contract for the pure WebGL renderer probe from
// super-pinkie ui/injections/laolao-platform-surface.js (20 lines).
import { describe, expect, it } from "vitest";
import { classifyRenderer, PLATFORM_SURFACE_LITE_ATTRIBUTE } from "./platform-surface.ts";

describe("PLATFORM_SURFACE_LITE_ATTRIBUTE", () => {
  it("matches the retired lite-mode attribute", () => {
    expect(PLATFORM_SURFACE_LITE_ATTRIBUTE).toBe("data-pinkie-lite");
  });
});

describe("classifyRenderer", () => {
  it("reports unavailable when no WebGL context exists", () => {
    expect(classifyRenderer(null)).toEqual({
      software: true,
      renderer: "unavailable",
      lite: false,
    });
  });

  it("detects known software renderers case-insensitively", () => {
    for (const name of [
      "Google SwiftShader",
      "Microsoft Basic Render Driver",
      "llvmpipe (LLVM 15)",
      "Software Rasterizer",
    ]) {
      expect(classifyRenderer(name).software).toBe(true);
      expect(classifyRenderer(name).renderer).toBe(name);
    }
  });

  it("treats hardware renderers as non-software and always lite:false", () => {
    expect(classifyRenderer("Apple M2 Pro")).toEqual({
      software: false,
      renderer: "Apple M2 Pro",
      lite: false,
    });
  });

  it("coerces non-string renderer values", () => {
    const result = classifyRenderer(123);
    expect(result.renderer).toBe("123");
    expect(result.software).toBe(false);
  });

  it("never enables lite mode even for software rendering", () => {
    expect(classifyRenderer("swiftshader").lite).toBe(false);
  });
});
