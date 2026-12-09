// Control UI tests cover string-coerce re-exports.
import { describe, expect, it } from "vitest";
import * as mod from "./string-coerce.ts";

describe("string-coerce re-exports", () => {
  it("exposes the normalization helpers as functions", () => {
    for (const name of [
      "normalizeLowercaseStringOrEmpty",
      "normalizeOptionalLowercaseString",
      "normalizeOptionalString",
      "normalizeStringEntries",
      "sortUniqueStrings",
      "uniqueStrings",
    ] as const) {
      expect(typeof mod[name]).toBe("function");
    }
  });

  it("behaves sanely on basic input", () => {
    expect(mod.normalizeLowercaseStringOrEmpty("  AbC ")).toBe("abc");
    expect(mod.normalizeOptionalString("   ")).toBeUndefined();
    expect(mod.uniqueStrings(["a", "a", "b"])).toEqual(["a", "b"]);
  });
});
