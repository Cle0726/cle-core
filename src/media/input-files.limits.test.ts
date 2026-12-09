// Input file limit tests cover MIME normalization and default limit resolution.
import { describe, expect, it } from "vitest";
import {
  DEFAULT_INPUT_IMAGE_MAX_BYTES,
  DEFAULT_INPUT_IMAGE_MIMES,
  DEFAULT_INPUT_MAX_REDIRECTS,
  DEFAULT_INPUT_TIMEOUT_MS,
  normalizeMimeList,
  normalizeMimeType,
  resolveInputFileLimits,
} from "./input-files.js";

describe("normalizeMimeType", () => {
  it("strips parameters and lowercases", () => {
    expect(normalizeMimeType("Text/Plain; charset=UTF-8")).toBe("text/plain");
  });

  it("trims surrounding whitespace", () => {
    expect(normalizeMimeType("  image/PNG  ")).toBe("image/png");
  });

  it.each([undefined, "", "   ", ";charset=utf-8"])("returns undefined for %j", (value) => {
    expect(normalizeMimeType(value)).toBeUndefined();
  });
});

describe("normalizeMimeList", () => {
  it("normalizes and de-duplicates configured values", () => {
    const set = normalizeMimeList(["Image/PNG", "image/png; q=1", "text/plain"], ["x/y"]);
    expect([...set].toSorted()).toEqual(["image/png", "text/plain"]);
  });

  it("falls back when values are undefined or empty", () => {
    expect([...normalizeMimeList(undefined, ["A/B"])]).toEqual(["a/b"]);
    expect([...normalizeMimeList([], ["A/B"])]).toEqual(["a/b"]);
  });

  it("drops blank entries", () => {
    expect([...normalizeMimeList(["", "  ", "text/csv"], ["x/y"])]).toEqual(["text/csv"]);
  });
});

describe("resolveInputFileLimits", () => {
  it("returns stable defaults without config", () => {
    const limits = resolveInputFileLimits();
    expect(limits.allowUrl).toBe(true);
    expect(limits.maxBytes).toBe(5 * 1024 * 1024);
    expect(limits.maxChars).toBe(60_000);
    expect(limits.maxRedirects).toBe(DEFAULT_INPUT_MAX_REDIRECTS);
    expect(limits.timeoutMs).toBe(DEFAULT_INPUT_TIMEOUT_MS);
    expect(limits.pdf).toEqual({ maxPages: 4, maxPixels: 4_000_000, minTextChars: 200 });
    expect(limits.allowedMimes.has("application/pdf")).toBe(true);
    expect(limits.allowedMimes.has("text/plain")).toBe(true);
  });

  it("applies overrides including falsy values", () => {
    const limits = resolveInputFileLimits({
      allowUrl: false,
      allowedMimes: ["Text/CSV"],
      maxBytes: 10,
      maxChars: 0,
      maxRedirects: 0,
      timeoutMs: 5,
      pdf: { maxPages: 1, maxPixels: 2, minTextChars: 0 },
    });
    expect(limits.allowUrl).toBe(false);
    expect([...limits.allowedMimes]).toEqual(["text/csv"]);
    expect(limits.maxBytes).toBe(10);
    expect(limits.maxChars).toBe(0);
    expect(limits.maxRedirects).toBe(0);
    expect(limits.timeoutMs).toBe(5);
    expect(limits.pdf).toEqual({ maxPages: 1, maxPixels: 2, minTextChars: 0 });
  });

  it("fills missing pdf fields from defaults", () => {
    expect(resolveInputFileLimits({ pdf: { maxPages: 9 } }).pdf).toEqual({
      maxPages: 9,
      maxPixels: 4_000_000,
      minTextChars: 200,
    });
  });
});

describe("input image defaults", () => {
  it("exposes the image MIME allowlist and byte cap", () => {
    expect(DEFAULT_INPUT_IMAGE_MIMES).toContain("image/jpeg");
    expect(DEFAULT_INPUT_IMAGE_MIMES).toContain("image/heic");
    expect(DEFAULT_INPUT_IMAGE_MAX_BYTES).toBe(10 * 1024 * 1024);
  });
});
