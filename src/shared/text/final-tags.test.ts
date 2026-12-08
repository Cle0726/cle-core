import { describe, expect, it } from "vitest";
import { findFinalTagMatches, stripFinalTags } from "./final-tags.js";

describe("findFinalTagMatches", () => {
  it("finds open and close tags with positions", () => {
    const text = "a<final>b</final>";
    expect(findFinalTagMatches(text)).toEqual([
      { index: 1, text: "<final>", isClose: false, isSelfClosing: false },
      { index: 9, text: "</final>", isClose: true, isSelfClosing: false },
    ]);
  });

  it("is case-insensitive and tolerates inner whitespace", () => {
    const matches = findFinalTagMatches("< FINAL >x</ Final >");
    expect(matches.map((m) => m.isClose)).toEqual([false, true]);
  });

  it("detects self-closing tags and valid attributes", () => {
    expect(findFinalTagMatches("<final/>")[0]).toMatchObject({ isSelfClosing: true });
    expect(findFinalTagMatches('<final id="a b" data=x flag />')[0]).toMatchObject({
      isClose: false,
      isSelfClosing: true,
    });
  });

  it("rejects lookalike names", () => {
    expect(findFinalTagMatches("<finalize>")).toEqual([]);
    expect(findFinalTagMatches("<finals>")).toEqual([]);
    expect(findFinalTagMatches("<div>")).toEqual([]);
  });

  it("rejects malformed attributes and close tags with extras", () => {
    expect(findFinalTagMatches('<final id="unterminated>')).toEqual([]);
    expect(findFinalTagMatches("<final id=>")).toEqual([]);
    expect(findFinalTagMatches("<final a=b'c>")).toEqual([]);
    expect(findFinalTagMatches("</final extra>")).toEqual([]);
  });

  it("returns no matches for plain text", () => {
    expect(findFinalTagMatches("no tags here")).toEqual([]);
  });
});

describe("stripFinalTags", () => {
  it("removes valid tags and keeps the enclosed text", () => {
    expect(stripFinalTags("before <final>answer</final> after")).toBe("before answer after");
  });

  it("keeps lookalike and unrelated tags", () => {
    expect(stripFinalTags("<finalize>x</finalize> <b>y</b>")).toBe(
      "<finalize>x</finalize> <b>y</b>",
    );
  });

  it("returns text unchanged when there are no tags", () => {
    expect(stripFinalTags("plain")).toBe("plain");
    expect(stripFinalTags("")).toBe("");
  });
});
