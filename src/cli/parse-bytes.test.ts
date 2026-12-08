// Byte-size parser tests cover units, default unit, rounding and invalid input.
import { describe, expect, it } from "vitest";
import { parseByteSize } from "./parse-bytes.js";

describe("parseByteSize", () => {
  it("parses bare numbers as bytes by default", () => {
    expect(parseByteSize("500")).toBe(500);
    expect(parseByteSize("  42  ")).toBe(42);
  });

  it("parses binary units case-insensitively", () => {
    expect(parseByteSize("1kb")).toBe(1024);
    expect(parseByteSize("1K")).toBe(1024);
    expect(parseByteSize("10MB")).toBe(10 * 1024 ** 2);
    expect(parseByteSize("1g")).toBe(1024 ** 3);
    expect(parseByteSize("1tb")).toBe(1024 ** 4);
  });

  it("supports fractional values with rounding", () => {
    expect(parseByteSize("1.5kb")).toBe(1536);
    expect(parseByteSize("0.5b")).toBe(1);
  });

  it("honors defaultUnit for bare numbers only", () => {
    expect(parseByteSize("2", { defaultUnit: "kb" })).toBe(2048);
    expect(parseByteSize("2b", { defaultUnit: "kb" })).toBe(2);
  });

  it("rejects empty input", () => {
    expect(() => parseByteSize("")).toThrow(/empty/);
    expect(() => parseByteSize("   ")).toThrow(/empty value/);
  });

  it("rejects malformed values", () => {
    expect(() => parseByteSize("-1kb")).toThrow(/Invalid byte size/);
    expect(() => parseByteSize("abc")).toThrow(/Invalid byte size/);
    expect(() => parseByteSize("1 kb")).toThrow(/Invalid byte size/);
  });

  it("rejects unknown units and names the unit", () => {
    expect(() => parseByteSize("5xb")).toThrow(/unknown unit "xb"/);
  });
});
