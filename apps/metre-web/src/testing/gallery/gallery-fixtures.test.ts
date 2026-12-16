import { describe, expect, it } from "vitest";
import { buildGalleryFixtures, parseGalleryQuery } from "./gallery-fixtures.js";

// Same §5.3 "pure brand zero-leak" acceptance line as scenarios.test.ts /
// scenario-loader.test.ts: none of these third-party brand words may appear
// anywhere in text this module touches or produces.
const FORBIDDEN_BRAND_WORDS = ["T3", "OpenClaw", "OpenMaus", "Artifacts"];

function collectStrings(value: unknown, out: string[] = []): string[] {
  if (typeof value === "string") {
    out.push(value);
  } else if (Array.isArray(value)) {
    for (const item of value) {
      collectStrings(item, out);
    }
  } else if (value !== null && typeof value === "object") {
    for (const nested of Object.values(value as Record<string, unknown>)) {
      collectStrings(nested, out);
    }
  }
  return out;
}

describe("parseGalleryQuery", () => {
  it("is off for an absent gallery param", () => {
    expect(parseGalleryQuery("")).toEqual({ show: false });
    expect(parseGalleryQuery("?scenario=mw-home-recap")).toEqual({ show: false });
  });

  it.each(["0", "true", "yes", "01", " 1"])("is off for gallery=%j (only exactly \"1\" turns it on)", (raw) => {
    expect(parseGalleryQuery(`?gallery=${encodeURIComponent(raw)}`)).toEqual({ show: false });
  });

  it("turns on with gallery=1, defaulting theme to day", () => {
    expect(parseGalleryQuery("?gallery=1")).toEqual({ show: true, theme: "day", only: null });
    expect(parseGalleryQuery("gallery=1")).toEqual({ show: true, theme: "day", only: null });
  });

  it("honors theme=night, and falls back to day for any other theme value", () => {
    expect(parseGalleryQuery("?gallery=1&theme=night")).toEqual({ show: true, theme: "night", only: null });
    expect(parseGalleryQuery("?gallery=1&theme=day")).toEqual({ show: true, theme: "day", only: null });
    expect(parseGalleryQuery("?gallery=1&theme=bogus")).toEqual({ show: true, theme: "day", only: null });
  });

  it("parses only= to isolate a single gallery section", () => {
    expect(parseGalleryQuery("?gallery=1&only=metre-lock-gate")).toEqual({
      show: true,
      theme: "day",
      only: "metre-lock-gate",
    });
    expect(parseGalleryQuery("?gallery=1&only=")).toEqual({ show: true, theme: "day", only: null });
  });
});

describe("buildGalleryFixtures", () => {
  it("is deterministic -- two calls are deep-equal", () => {
    expect(buildGalleryFixtures()).toEqual(buildGalleryFixtures());
  });

  it("returns non-empty data for every named section", () => {
    const f = buildGalleryFixtures();
    expect(f.sidebar.roots.length).toBeGreaterThan(0);
    expect(f.sidebar.selectedKey.length).toBeGreaterThan(0);
    expect(f.topbar.sessionLabel.length).toBeGreaterThan(0);
    expect(f.timelineItems.length).toBeGreaterThan(0);
    // Metre has no explanatory copy on the empty stage.
    expect(f.homeStage.guideText).toBe("");
    expect(f.ensembleBoard.voices.length).toBeGreaterThan(0);
    expect(f.approvalQueue.primary).not.toBeNull();
    expect(f.approvalQueue.queued.length).toBeGreaterThan(0);
    expect(f.commandPaletteCandidates.length).toBeGreaterThan(0);
    expect(f.engineMenuState.engines.length).toBeGreaterThan(0);
    expect(f.askCard.question.length).toBeGreaterThan(0);
    expect(f.askCard.options.length).toBeGreaterThan(0);
    expect(f.lockStatus.locked).toBe(true);
  });

  it("never leaks a third-party brand word anywhere in its data", () => {
    const strings = collectStrings(buildGalleryFixtures());
    for (const word of FORBIDDEN_BRAND_WORDS) {
      const hit = strings.find((s) => s.includes(word));
      expect(hit).toBeUndefined();
    }
  });
});
