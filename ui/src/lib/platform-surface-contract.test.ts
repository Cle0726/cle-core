// @vitest-environment node
// K6-17 (#105, #402): classify synthetic labels only, without a platform probe.
import { describe, expect, it } from "vitest";
import { classifyRenderer } from "./platform-surface.ts";

describe("classifyRenderer label contract", () => {
  it("reports both missing inputs as unavailable while keeping full visuals", () => {
    for (const input of [null, undefined]) {
      expect(classifyRenderer(input)).toStrictEqual({
        software: true,
        renderer: "unavailable",
        lite: false,
      });
    }
  });

  it("keeps supplied labels verbatim, even an empty string or the fallback text", () => {
    for (const renderer of ["", "0", "unavailable", "  sample  "]) {
      expect(classifyRenderer(renderer)).toStrictEqual({ software: false, renderer, lite: false });
    }
  });

  it("recognizes every software marker on consecutive calls without changing the label", () => {
    for (const renderer of [
      "sWifTShader",
      "sample (BASIC RENDER DRIVER)",
      "sample-LLVMPIPE-end",
      "  SoFtWaRe sample  ",
    ]) {
      for (let pass = 1; pass <= 3; pass++) {
        expect(classifyRenderer(renderer), `${renderer} pass ${pass}`).toStrictEqual({
          software: true,
          renderer,
          lite: false,
        });
      }
    }
  });
});
