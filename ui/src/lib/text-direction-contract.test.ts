// @vitest-environment node
// K6-26 B-T3: the helper's first-significant-code-point heuristic only,
// not full Unicode bidi resolution or rendered paragraph layout.
import { describe, expect, it } from "vitest";
import { detectTextDirection } from "./text-direction.ts";

describe("detectTextDirection code-point boundaries", () => {
  it("recognizes a leading letter from each supported script before Latin text", () => {
    for (const [script, letter] of [
      ["Hebrew", "\u05D0"],
      ["Arabic", "\u0627"],
      ["Syriac", "\u0710"],
      ["Thaana", "\u0780"],
      ["Nko", "\u07CA"],
      ["Samaritan", "\u0800"],
      ["Mandaic", "\u0840"],
      ["Adlam", "\u{1E900}"],
      ["Phoenician", "\u{10900}"],
      ["Lydian", "\u{10920}"],
    ] as const) {
      expect(detectTextDirection(`${letter} abc`), script).toBe("rtl");
    }
  });

  it("skips whitespace, punctuation and symbols including supplementary symbols", () => {
    expect(detectTextDirection(" \t«☆»\u05D0")).toBe("rtl");
    expect(detectTextDirection("\u{1F680} \u{1E900}")).toBe("rtl");
    expect(detectTextDirection(" \n«☆»\u{1F680} ")).toBe("ltr");
  });

  it("does not let a later RTL letter override the first significant character", () => {
    expect(detectTextDirection("**abc \u05D0")).toBe("ltr");
    expect(detectTextDirection("示例 \u0627")).toBe("ltr");
    expect(detectTextDirection("\u{1F680} A \u{10900}")).toBe("ltr");
  });
});
