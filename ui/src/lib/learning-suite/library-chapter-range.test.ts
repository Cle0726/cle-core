// @vitest-environment node
import { describe, expect, it } from "vitest";
import { computeLibraryChapterRange } from "./library.ts";

describe("computeLibraryChapterRange", () => {
  it("switches PDF chapters at the next heading, not a page earlier", () => {
    const book = {
      type: "pdf",
      locations: 30,
      outline: [{ location: 1 }, { location: 12 }, { location: 19 }],
    };
    expect(computeLibraryChapterRange(book, 11)).toStrictEqual({ start: 1, end: 11 });
    expect(computeLibraryChapterRange(book, 12)).toStrictEqual({ start: 12, end: 18 });
    expect(computeLibraryChapterRange(book, 15)).toStrictEqual({ start: 12, end: 18 });
  });

  it("caps long PDF chapters at 40 pages including the first", () => {
    const book = {
      type: "pdf",
      locations: 200,
      outline: [{ location: 1 }, { location: 12 }, { location: 90 }],
    };
    expect(computeLibraryChapterRange(book, 12)).toStrictEqual({ start: 12, end: 51 });
    expect(computeLibraryChapterRange(book, 14)).toStrictEqual({ start: 12, end: 51 });
  });

  it("handles the lead-in and the five-page PDF fallback", () => {
    const book = { type: "pdf", locations: 30, outline: [{ location: 8 }, { location: 12 }] };
    expect(computeLibraryChapterRange(book, 5)).toStrictEqual({ start: 5, end: 7 });
    expect(computeLibraryChapterRange(book, 14)).toStrictEqual({ start: 12, end: 16 });
    expect(computeLibraryChapterRange({ type: "pdf", locations: 20 }, 10)).toStrictEqual({
      start: 10,
      end: 14,
    });
  });

  it("stops at the end of a PDF even with an empty outline", () => {
    const book = { type: "pdf", locations: 23, outline: [] };
    expect(computeLibraryChapterRange(book, 22)).toStrictEqual({ start: 22, end: 23 });
    expect(computeLibraryChapterRange(book, 23)).toStrictEqual({ start: 23, end: 23 });
  });

  it("keeps EPUB and article ranges at the current location despite headings", () => {
    const data = { locations: 30, outline: [{ location: 1 }, { location: 12 }] };
    expect(computeLibraryChapterRange({ ...data, type: "epub" }, 14)).toStrictEqual({
      start: 14,
      end: 14,
    });
    expect(computeLibraryChapterRange({ ...data, type: "article" }, 14)).toStrictEqual({
      start: 14,
      end: 14,
    });
  });
});
