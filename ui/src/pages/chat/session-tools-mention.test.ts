// Pure-function tests for the composer's @-mention query parsing and fuzzy
// ranking (K6-26, laolao-session-tools.js "C2 @ mentions"). Written red-first.

import { describe, expect, it } from "vitest";
import { mentionFuzzyScore, parseMentionQuery } from "./session-tools-mention.ts";

describe("parseMentionQuery", () => {
  it("finds an @query right before the caret", () => {
    const result = parseMentionQuery("hello @wor", 10);
    expect(result).toEqual({ query: "wor", start: 6 });
  });

  it("requires the @ to be at the start or after whitespace/paren", () => {
    expect(parseMentionQuery("email@foo", 9)).toBeNull();
    expect(parseMentionQuery("(@tag", 5)).toEqual({ query: "tag", start: 1 });
  });

  it("returns an empty query right after a bare @", () => {
    expect(parseMentionQuery("hi @", 4)).toEqual({ query: "", start: 3 });
  });

  it("returns null when there is no @ before the caret", () => {
    expect(parseMentionQuery("just plain text", 16)).toBeNull();
  });

  it("returns null once the query exceeds 40 characters", () => {
    const long = "@" + "a".repeat(41);
    expect(parseMentionQuery(long, long.length)).toBeNull();
  });

  it("stops the query at whitespace", () => {
    expect(parseMentionQuery("@foo bar", 4)).toEqual({ query: "foo", start: 0 });
  });

  it("uses the caret position, not the full text length", () => {
    expect(parseMentionQuery("@foo bar", 8)).toBeNull();
  });
});

describe("mentionFuzzyScore", () => {
  it("scores an empty query as a full match (1)", () => {
    expect(mentionFuzzyScore("anything", "")).toBe(1);
  });

  it("scores a direct substring match higher the earlier it appears", () => {
    const early = mentionFuzzyScore("readme.md", "read");
    const late = mentionFuzzyScore("my-readme.md", "read");
    expect(early).toBeGreaterThan(late);
    expect(early).toBeGreaterThan(1);
  });

  it("is case-insensitive", () => {
    expect(mentionFuzzyScore("README.md", "read")).toBeGreaterThan(1);
  });

  it("scores a subsequence (non-contiguous) match as 1 when not a substring", () => {
    expect(mentionFuzzyScore("readme.md", "rm")).toBe(1);
  });

  it("scores 0 when the query characters cannot be found in order", () => {
    expect(mentionFuzzyScore("readme.md", "zzz")).toBe(0);
  });
});
