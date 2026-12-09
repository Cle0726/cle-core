// Daemon arg-split tests cover quote and escape handling in service command lines.
import { describe, expect, it } from "vitest";
import { splitArgsPreservingQuotes } from "./arg-split.js";

describe("splitArgsPreservingQuotes", () => {
  it("splits on whitespace and drops empty segments", () => {
    expect(splitArgsPreservingQuotes("  a   b\tc\n")).toEqual(["a", "b", "c"]);
    expect(splitArgsPreservingQuotes("")).toEqual([]);
  });

  it("keeps double-quoted segments together by default", () => {
    expect(splitArgsPreservingQuotes('node "my script.js" --flag')).toEqual([
      "node",
      "my script.js",
      "--flag",
    ]);
  });

  it("does not treat single quotes as quotes unless enabled", () => {
    expect(splitArgsPreservingQuotes("a 'b c'")).toEqual(["a", "'b", "c'"]);
    expect(splitArgsPreservingQuotes("a 'b c'", { quoteChars: ["'"] })).toEqual(["a", "b c"]);
  });

  it("supports quotes in the middle of an item when quoteStart is anywhere", () => {
    expect(splitArgsPreservingQuotes('--name="a b"')).toEqual(["--name=a b"]);
  });

  it("only opens quotes at item start when quoteStart is item-start", () => {
    expect(splitArgsPreservingQuotes('--name="a b"', { quoteStart: "item-start" })).toEqual([
      '--name="a',
      'b"',
    ]);
  });

  it("consumes escaped bytes in backslash mode", () => {
    expect(splitArgsPreservingQuotes("a\\ b c", { escapeMode: "backslash" })).toEqual(["a b", "c"]);
    expect(splitArgsPreservingQuotes('"a\\"b"', { escapeMode: "backslash" })).toEqual(['a"b']);
  });

  it("drops a trailing lone backslash in backslash mode", () => {
    expect(splitArgsPreservingQuotes("abc\\", { escapeMode: "backslash" })).toEqual(["abc"]);
  });

  it("escapes only double quotes in backslash-quote-only mode", () => {
    expect(
      splitArgsPreservingQuotes('"C:\\Program Files\\node.exe" "say \\"hi\\""', {
        escapeMode: "backslash-quote-only",
      }),
    ).toEqual(["C:\\Program Files\\node.exe", 'say "hi"']);
  });

  it("keeps backslashes literal when escape mode is none", () => {
    expect(splitArgsPreservingQuotes("C:\\a\\b d")).toEqual(["C:\\a\\b", "d"]);
  });
});
