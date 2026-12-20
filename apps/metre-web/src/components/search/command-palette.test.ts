import { describe, expect, it } from "vitest";
import {
  fuzzyMatchScore,
  rankCommandPaletteCandidates,
  stepPaletteSelection,
} from "./command-palette.ts";
import type { CommandPaletteCandidate } from "./command-palette.ts";

describe("fuzzyMatchScore", () => {
  it("returns 0 for a blank query against any haystack", () => {
    expect(fuzzyMatchScore("重构侧栏", "")).toBe(0);
    expect(fuzzyMatchScore("重构侧栏", "   ")).toBe(0);
  });

  it("matches an exact substring", () => {
    expect(fuzzyMatchScore("重构侧栏组件", "侧栏")).not.toBeNull();
  });

  it("matches a scattered (non-contiguous) subsequence", () => {
    expect(fuzzyMatchScore("deploy pipeline", "dpl")).not.toBeNull();
  });

  it("returns null when characters appear out of order", () => {
    expect(fuzzyMatchScore("abc", "cab")).toBeNull();
  });

  it("returns null when a needle character is entirely absent", () => {
    expect(fuzzyMatchScore("abc", "abz")).toBeNull();
  });

  it("is case-insensitive", () => {
    expect(fuzzyMatchScore("Deploy Pipeline", "DEPLOY")).not.toBeNull();
  });

  it("scores a contiguous match higher than a scattered one of equal length", () => {
    const contiguous = fuzzyMatchScore("deploy", "dep");
    const scattered = fuzzyMatchScore("dxexpx", "dep");
    expect(contiguous).not.toBeNull();
    expect(scattered).not.toBeNull();
    expect(contiguous as number).toBeGreaterThan(scattered as number);
  });

  it("scores an earlier first match higher than a later one", () => {
    const early = fuzzyMatchScore("deploy", "d");
    const late = fuzzyMatchScore("xxxxxxxxxxd", "d");
    expect(early as number).toBeGreaterThan(late as number);
  });
});

describe("rankCommandPaletteCandidates", () => {
  const candidates: readonly CommandPaletteCandidate[] = [
    { id: "s1", kind: "session", label: "部署流水线会话" },
    { id: "a1", kind: "action", label: "新建会话" },
    { id: "s2", kind: "session", label: "重构侧栏" },
  ];

  it("returns all candidates unscored, in original order, for a blank query", () => {
    const results = rankCommandPaletteCandidates(candidates, "");
    expect(results.map((r) => r.candidate.id)).toEqual(["s1", "a1", "s2"]);
    expect(results.every((r) => r.score === 0)).toBe(true);
  });

  it.each(["Café", "Cafe\u0301", "한글", "한글".normalize("NFD")])(
    "ranks canonically equivalent titles together without changing their labels (%s)",
    (query) => {
      const titles: CommandPaletteCandidate[] = [
        { id: "first", kind: "session", label: query.normalize("NFD") },
        { id: "second", kind: "session", label: query.normalize("NFC") },
      ];
      const results = rankCommandPaletteCandidates(titles, query.toUpperCase());
      expect(results.map((result) => result.candidate)).toEqual(titles);
      expect(results[0]!.score).toBe(results[1]!.score);
      expect(results[0]!.candidate).toBe(titles[0]);
    },
  );

  it("filters out candidates that don't match at all", () => {
    const results = rankCommandPaletteCandidates(candidates, "侧栏");
    expect(results.map((r) => r.candidate.id)).toEqual(["s2"]);
  });

  it("ranks a stronger match above a weaker one", () => {
    const mixed: readonly CommandPaletteCandidate[] = [
      { id: "weak", kind: "session", label: "x-e-p-l-o-y" },
      { id: "strong", kind: "session", label: "deploy" },
    ];
    const results = rankCommandPaletteCandidates(mixed, "eploy");
    expect(results.map((r) => r.candidate.id)).toEqual(["strong", "weak"]);
  });

  it("breaks score ties by original input order (stable sort)", () => {
    const tied: readonly CommandPaletteCandidate[] = [
      { id: "first", kind: "session", label: "abc" },
      { id: "second", kind: "action", label: "abc" },
    ];
    const results = rankCommandPaletteCandidates(tied, "abc");
    expect(results.map((r) => r.candidate.id)).toEqual(["first", "second"]);
  });

  it("mixes session and action kinds in the same ranked list", () => {
    const results = rankCommandPaletteCandidates(candidates, "会话");
    expect(results.map((r) => r.candidate.kind).toSorted()).toEqual(["action", "session"]);
  });
});

describe("stepPaletteSelection", () => {
  it("returns null for an empty results list", () => {
    expect(stepPaletteSelection(0, null, "next")).toBeNull();
  });

  it("starts at index 0 when stepping next from null", () => {
    expect(stepPaletteSelection(3, null, "next")).toBe(0);
  });

  it("starts at the last index when stepping previous from null", () => {
    expect(stepPaletteSelection(3, null, "previous")).toBe(2);
  });

  it("wraps forward past the last row", () => {
    expect(stepPaletteSelection(3, 2, "next")).toBe(0);
  });

  it("wraps backward past the first row", () => {
    expect(stepPaletteSelection(3, 0, "previous")).toBe(2);
  });
});

it("ranks adjacent characters after a supplementary character above scattered matches", () => {
  const candidates = [
    { kind: "session", id: "gap", label: "𠮷田家" },
    { kind: "session", id: "adjacent", label: "𠮷家" },
  ] as const;
  expect(rankCommandPaletteCandidates(candidates, "𠮷家")[0]?.candidate.id).toBe("adjacent");
});

it("gives the same prefix bonus after one emoji as after one BMP character", () => {
  expect(fuzzyMatchScore("🎵计划", "计划")).toBe(fuzzyMatchScore("新计划", "计划"));
});
