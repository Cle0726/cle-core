// Covers semver parsing, legacy beta normalization, and precedence comparison.
import { describe, expect, it } from "vitest";
import {
  compareComparableSemver,
  comparePrereleaseIdentifiers,
  normalizeLegacyDotBetaVersion,
  parseComparableSemver,
} from "./semver-compare.js";

describe("normalizeLegacyDotBetaVersion", () => {
  it("converts dot-beta tags to semver prerelease", () => {
    expect(normalizeLegacyDotBetaVersion("1.2.3.beta.4")).toBe("1.2.3-beta.4");
    expect(normalizeLegacyDotBetaVersion("v1.2.3.beta")).toBe("v1.2.3-beta");
  });

  it("trims and leaves other versions untouched", () => {
    expect(normalizeLegacyDotBetaVersion("  1.2.3  ")).toBe("1.2.3");
    expect(normalizeLegacyDotBetaVersion("1.2.3-beta.1")).toBe("1.2.3-beta.1");
  });
});

describe("parseComparableSemver", () => {
  it("parses stable, v-prefixed, prerelease and build versions", () => {
    expect(parseComparableSemver("1.2.3")).toEqual({
      major: 1,
      minor: 2,
      patch: 3,
      prerelease: null,
    });
    expect(parseComparableSemver("v2.0.1-rc.1+build.5")).toEqual({
      major: 2,
      minor: 0,
      patch: 1,
      prerelease: ["rc", "1"],
    });
  });

  it("returns null for empty or invalid input", () => {
    expect(parseComparableSemver(undefined)).toBeNull();
    expect(parseComparableSemver(null)).toBeNull();
    expect(parseComparableSemver("")).toBeNull();
    expect(parseComparableSemver("1.2")).toBeNull();
    expect(parseComparableSemver("latest")).toBeNull();
  });

  it("only accepts legacy dot-beta when requested", () => {
    expect(parseComparableSemver("1.2.3.beta.2")).toBeNull();
    expect(parseComparableSemver("1.2.3.beta.2", { normalizeLegacyDotBeta: true })).toEqual({
      major: 1,
      minor: 2,
      patch: 3,
      prerelease: ["beta", "2"],
    });
  });
});

describe("comparePrereleaseIdentifiers", () => {
  it("treats stable as higher than prerelease", () => {
    expect(comparePrereleaseIdentifiers(null, null)).toBe(0);
    expect(comparePrereleaseIdentifiers(null, ["beta"])).toBe(1);
    expect(comparePrereleaseIdentifiers(["beta"], null)).toBe(-1);
  });

  it("orders numeric before string and numerics numerically", () => {
    expect(comparePrereleaseIdentifiers(["1"], ["alpha"])).toBe(-1);
    expect(comparePrereleaseIdentifiers(["alpha"], ["1"])).toBe(1);
    expect(comparePrereleaseIdentifiers(["2"], ["10"])).toBe(-1);
    expect(comparePrereleaseIdentifiers(["beta"], ["alpha"])).toBe(1);
  });

  it("ranks shorter identifier lists lower when prefixes match", () => {
    expect(comparePrereleaseIdentifiers(["beta"], ["beta", "1"])).toBe(-1);
    expect(comparePrereleaseIdentifiers(["beta", "1"], ["beta"])).toBe(1);
    expect(comparePrereleaseIdentifiers(["beta", "1"], ["beta", "1"])).toBe(0);
  });
});

describe("compareComparableSemver", () => {
  const p = (v: string) => parseComparableSemver(v);

  it("returns null when either side is unparsed", () => {
    expect(compareComparableSemver(null, p("1.0.0"))).toBeNull();
    expect(compareComparableSemver(p("1.0.0"), null)).toBeNull();
  });

  it("compares major, minor, patch in order", () => {
    expect(compareComparableSemver(p("1.0.0"), p("2.0.0"))).toBe(-1);
    expect(compareComparableSemver(p("1.3.0"), p("1.2.9"))).toBe(1);
    expect(compareComparableSemver(p("1.2.3"), p("1.2.4"))).toBe(-1);
    expect(compareComparableSemver(p("1.2.3"), p("1.2.3"))).toBe(0);
  });

  it("falls back to prerelease precedence", () => {
    expect(compareComparableSemver(p("1.2.3-beta.1"), p("1.2.3"))).toBe(-1);
    expect(compareComparableSemver(p("1.2.3-beta.2"), p("1.2.3-beta.10"))).toBe(-1);
  });
});
