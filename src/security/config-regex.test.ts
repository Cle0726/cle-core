// Covers config regex compilation with safe-regex guardrails.
import { describe, expect, it } from "vitest";
import { compileConfigRegex, compileConfigRegexes } from "./config-regex.js";

describe("compileConfigRegex", () => {
  it("returns null for blank patterns", () => {
    expect(compileConfigRegex("")).toBeNull();
    expect(compileConfigRegex("   ")).toBeNull();
  });

  it("compiles a safe pattern and keeps flags", () => {
    const compiled = compileConfigRegex("foo\\d+", "i");
    expect(compiled).not.toBeNull();
    expect(compiled?.reason).toBeNull();
    expect(compiled?.pattern).toBe("foo\\d+");
    expect(compiled?.flags).toBe("i");
    expect(compiled?.regex?.test("FOO12")).toBe(true);
  });

  it("rejects unsafe nested repetition", () => {
    const compiled = compileConfigRegex("(a+)+$");
    expect(compiled?.regex).toBeNull();
    expect(compiled?.reason).toBe("unsafe-nested-repetition");
    expect(compiled?.pattern).toBe("(a+)+$");
  });

  it("rejects invalid regex syntax", () => {
    const compiled = compileConfigRegex("(invalid");
    expect(compiled?.regex).toBeNull();
    expect(compiled?.reason).toBe("invalid-regex");
  });
});

describe("compileConfigRegexes", () => {
  it("returns empty results for an empty list", () => {
    expect(compileConfigRegexes([])).toEqual({ regexes: [], rejected: [] });
  });

  it("skips blanks, keeps safe regexes and reports rejected ones", () => {
    const { regexes, rejected } = compileConfigRegexes(
      ["abc", "", "(a+)+$", "(invalid", "x.z"],
      "i",
    );
    expect(regexes).toHaveLength(2);
    expect(regexes[0].test("ABC")).toBe(true);
    expect(regexes[1].test("XyZ")).toBe(true);
    expect(rejected).toEqual([
      { pattern: "(a+)+$", flags: "i", reason: "unsafe-nested-repetition" },
      { pattern: "(invalid", flags: "i", reason: "invalid-regex" },
    ]);
  });
});
