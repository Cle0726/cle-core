/** Tests lightweight glob compilation and matching used by agent policies. */
import { describe, expect, it } from "vitest";
import { compileGlobPatterns, matchesAnyGlobPattern } from "./glob-pattern.js";

const lower = (v: string) => v.trim().toLowerCase();

describe("compileGlobPatterns", () => {
  it("returns an empty list for non-array input", () => {
    expect(compileGlobPatterns({ raw: undefined, normalize: lower })).toEqual([]);
  });

  it("drops patterns that normalize to empty", () => {
    expect(compileGlobPatterns({ raw: ["", "   "], normalize: lower })).toEqual([]);
  });

  it("classifies all, exact and wildcard patterns", () => {
    const compiled = compileGlobPatterns({ raw: ["*", "Bash", "web_*"], normalize: lower });
    expect(compiled.map((p) => p.kind)).toEqual(["all", "exact", "regex"]);
  });
});

describe("matchesAnyGlobPattern", () => {
  it("matches nothing with no patterns", () => {
    expect(matchesAnyGlobPattern("bash", [])).toBe(false);
  });

  it("matches everything with a bare star", () => {
    const p = compileGlobPatterns({ raw: ["*"], normalize: lower });
    expect(matchesAnyGlobPattern("anything", p)).toBe(true);
    expect(matchesAnyGlobPattern("", p)).toBe(true);
  });

  it("matches exact values after normalization of the pattern", () => {
    const p = compileGlobPatterns({ raw: [" Bash "], normalize: lower });
    expect(matchesAnyGlobPattern("bash", p)).toBe(true);
    expect(matchesAnyGlobPattern("bash2", p)).toBe(false);
  });

  it("supports prefix, suffix and infix wildcards anchored at both ends", () => {
    const p = compileGlobPatterns({ raw: ["web_*", "*_read", "a*z"], normalize: lower });
    expect(matchesAnyGlobPattern("web_fetch", p)).toBe(true);
    expect(matchesAnyGlobPattern("file_read", p)).toBe(true);
    expect(matchesAnyGlobPattern("abcz", p)).toBe(true);
    expect(matchesAnyGlobPattern("xweb_fetch", p)).toBe(false);
    expect(matchesAnyGlobPattern("file_read_x", p)).toBe(false);
  });

  it("escapes regex metacharacters in patterns", () => {
    const p = compileGlobPatterns({ raw: ["a.b*", "(x)+"], normalize: lower });
    expect(matchesAnyGlobPattern("a.bcd", p)).toBe(true);
    expect(matchesAnyGlobPattern("axbcd", p)).toBe(false);
    expect(matchesAnyGlobPattern("(x)+", p)).toBe(true);
  });
});
