// Final tag tests cover tag detection, lookalike rejection, and stripping.
import { describe, expect, it } from "vitest";
import { findFinalTagMatches, stripFinalTags } from "./final-tags.js";

describe("findFinalTagMatches", () => {
  it("finds open and close tags with indexes", () => {
    const matches = findFinalTagMatches("a <final>b</final>");
    expect(matches).toEqual([
      { index: 2, text: "<final>", isClose: false, isSelfClosing: false },
      { index: 10, text: "</final>", isClose: true, isSelfClosing: false },
    ]);
  });

  it("is case-insensitive and tolerates inner whitespace", () => {
    const matches = findFinalTagMatches("< FINAL >x</ Final >");
    expect(matches.map((m) => m.isClose)).toEqual([false, true]);
  });

  it("recognizes self-closing tags and valid attributes", () => {
    const [self] = findFinalTagMatches("<final/>");
    expect(self).toMatchObject({ isSelfClosing: true, isClose: false });
    expect(findFinalTagMatches('<final id="a" data=b flag>')).toHaveLength(1);
    expect(findFinalTagMatches('<final id="a" />')[0]?.isSelfClosing).toBe(true);
  });

  it.each([
    "<finalize>",
    "<final-x>",
    "<finally>",
    "</final extra>",
    '<final id="unterminated>',
    "<final =x>",
    "<final a=>",
    "<final a='b>",
    "<div>",
    "<>",
  ])("rejects %s", (tag) => {
    expect(findFinalTagMatches(tag)).toEqual([]);
  });
});

describe("stripFinalTags", () => {
  it("removes tags and keeps enclosed text", () => {
    expect(stripFinalTags("<final>Answer</final>")).toBe("Answer");
    expect(stripFinalTags("pre <final>mid</final> post")).toBe("pre mid post");
  });

  it("leaves unrelated markup and plain text unchanged", () => {
    expect(stripFinalTags("<b>bold</b> <finalize>x</finalize>")).toBe(
      "<b>bold</b> <finalize>x</finalize>",
    );
    expect(stripFinalTags("")).toBe("");
  });
});
