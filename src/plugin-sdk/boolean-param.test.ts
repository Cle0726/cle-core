/**
 * Tests loose boolean param reading.
 */
import { describe, expect, it } from "vitest";
import { readBooleanParam } from "./boolean-param.js";

describe("readBooleanParam", () => {
  it("returns real booleans unchanged", () => {
    expect(readBooleanParam({ a: true }, "a")).toBe(true);
    expect(readBooleanParam({ a: false }, "a")).toBe(false);
  });

  it("parses case-insensitive trimmed strings", () => {
    expect(readBooleanParam({ a: " TRUE " }, "a")).toBe(true);
    expect(readBooleanParam({ a: "False" }, "a")).toBe(false);
  });

  it("returns undefined for missing or unrecognized values", () => {
    expect(readBooleanParam({}, "a")).toBeUndefined();
    expect(readBooleanParam({ a: "yes" }, "a")).toBeUndefined();
    expect(readBooleanParam({ a: 1 }, "a")).toBeUndefined();
  });
});
