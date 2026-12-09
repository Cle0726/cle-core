// Tests the plain-text tool-call grammar helpers used by repair and stream normalization.
import { describe, expect, it } from "vitest";
import {
  consumeJsonToolClosingMarker,
  consumeLineBreak,
  END_TOOL_REQUEST,
  findBracketedJsonPayloadStart,
  findHarmonyJsonPayloadStart,
  findJsonObjectEnd,
  findXmlishToolCallEnd,
  isPlainTextToolNameChar,
  isXmlishNameChar,
  matchesLiteralPrefix,
  skipHorizontalWhitespace,
  skipWhitespace,
} from "./grammar.js";

describe("character and prefix helpers", () => {
  it("matches complete literals and streaming prefixes only", () => {
    expect(matchesLiteralPrefix("[END", END_TOOL_REQUEST)).toBe(true);
    expect(matchesLiteralPrefix(`${END_TOOL_REQUEST} tail`, END_TOOL_REQUEST)).toBe(true);
    expect(matchesLiteralPrefix("[ENX", END_TOOL_REQUEST)).toBe(false);
  });

  it("restricts plain-text tool names to provider-safe ids", () => {
    expect(isPlainTextToolNameChar("a")).toBe(true);
    expect(isPlainTextToolNameChar("-")).toBe(true);
    expect(isPlainTextToolNameChar(".")).toBe(false);
    expect(isPlainTextToolNameChar(undefined)).toBe(false);
  });

  it("allows namespace punctuation in xml-ish names", () => {
    expect(isXmlishNameChar(".")).toBe(true);
    expect(isXmlishNameChar(":")).toBe(true);
    expect(isXmlishNameChar(" ")).toBe(false);
    expect(isXmlishNameChar(undefined)).toBe(false);
  });
});

describe("whitespace and line breaks", () => {
  it("skips only spaces and tabs horizontally", () => {
    expect(skipHorizontalWhitespace(" \t x", 0)).toBe(3);
    expect(skipHorizontalWhitespace(" \n x", 0)).toBe(1);
  });

  it("skips all whitespace including newlines", () => {
    expect(skipWhitespace(" \r\n\t x", 0)).toBe(5);
    expect(skipWhitespace("x", 0)).toBe(0);
  });

  it("consumes LF, CRLF and lone CR line breaks", () => {
    expect(consumeLineBreak("\nx", 0)).toBe(1);
    expect(consumeLineBreak("\r\nx", 0)).toBe(2);
    expect(consumeLineBreak("\rx", 0)).toBe(1);
    expect(consumeLineBreak("x", 0)).toBeNull();
  });
});

describe("findJsonObjectEnd", () => {
  it("returns the exclusive end of a balanced object", () => {
    const text = '{"a":{"b":1}} tail';
    expect(findJsonObjectEnd(text, 0)).toBe('{"a":{"b":1}}'.length);
  });

  it("ignores braces and escaped quotes inside strings", () => {
    const text = '{"a":"}\\"{"}x';
    expect(findJsonObjectEnd(text, 0)).toBe(text.length - 1);
  });

  it("returns null for unbalanced input", () => {
    expect(findJsonObjectEnd('{"a":{"b":1}', 0)).toBeNull();
  });

  it("returns null when the payload exceeds the byte cap", () => {
    expect(findJsonObjectEnd('{"a":1}', 0, 3)).toBeNull();
    expect(findJsonObjectEnd('{"a":1}', 0, 7)).toBe(7);
  });
});

describe("consumeJsonToolClosingMarker", () => {
  it("consumes [END_TOOL_REQUEST] and one trailing line break", () => {
    const text = `{}\n${END_TOOL_REQUEST}\nnext`;
    expect(consumeJsonToolClosingMarker(text, 2)).toBe(text.indexOf("next"));
  });

  it("consumes bracket close tags and harmony call markers", () => {
    const bracket = "{} [/tool]\nnext";
    expect(consumeJsonToolClosingMarker(bracket, 2)).toBe(bracket.indexOf("next"));
    const harmony = "{}<|call|>next";
    expect(consumeJsonToolClosingMarker(harmony, 2)).toBe(harmony.indexOf("next"));
  });

  it("only eats a line break when no marker follows", () => {
    expect(consumeJsonToolClosingMarker("{}\nnext", 2)).toBe(3);
    expect(consumeJsonToolClosingMarker("{}next", 2)).toBe(2);
  });
});

describe("payload start finders", () => {
  it("finds JSON after a bracketed tool header", () => {
    expect(findBracketedJsonPayloadStart('[tool]\n{"a":1}')).toBe(7);
    expect(findBracketedJsonPayloadStart('[tool] {"a":1}')).toBe(7);
    expect(findBracketedJsonPayloadStart('tool {"a":1}')).toBeNull();
    expect(findBracketedJsonPayloadStart("[tool]\ntext")).toBeNull();
    expect(findBracketedJsonPayloadStart("[tool")).toBeNull();
  });

  it("finds JSON after a harmony header with or without markers", () => {
    const full = '<|channel|>commentary to=read code<|message|>{"a":1}';
    expect(findHarmonyJsonPayloadStart(full)).toBe(full.indexOf("{"));
    const bare = 'commentary to=read code {"a":1}';
    expect(findHarmonyJsonPayloadStart(bare)).toBe(bare.indexOf("{"));
  });

  it("rejects harmony headers that are incomplete or unknown", () => {
    expect(findHarmonyJsonPayloadStart("weird to=read code {}")).toBeNull();
    expect(findHarmonyJsonPayloadStart("commentary read code {}")).toBeNull();
    expect(findHarmonyJsonPayloadStart("commentary to= code {}")).toBeNull();
    expect(findHarmonyJsonPayloadStart("commentary to=read {}")).toBeNull();
    expect(findHarmonyJsonPayloadStart("commentary to=read code text")).toBeNull();
  });
});

describe("findXmlishToolCallEnd", () => {
  it("returns the end of a complete function block", () => {
    const text = "<function=read><parameter=path>a</parameter></function>\nrest";
    expect(findXmlishToolCallEnd(text)).toBe(text.indexOf("rest"));
  });

  it("matches markers case-insensitively", () => {
    const text = "<FUNCTION=read><PARAMETER=path>a</PARAMETER></FUNCTION>";
    expect(findXmlishToolCallEnd(text)).toBe(text.length);
  });

  it("handles multiple parameters and bracketed headers", () => {
    const multi = "<function=x><parameter=a>1</parameter>\n<parameter=b>2</parameter></function>";
    expect(findXmlishToolCallEnd(multi)).toBe(multi.length);
    const bracketed = "[tool:x]\n<parameter=a>1</parameter>\nafter";
    expect(findXmlishToolCallEnd(bracketed)).toBe(bracketed.indexOf("after"));
  });

  it("returns null for incomplete or non-matching text", () => {
    expect(findXmlishToolCallEnd("<function=x><parameter=a>1")).toBeNull();
    expect(findXmlishToolCallEnd("<function=x>no params")).toBeNull();
    expect(findXmlishToolCallEnd("plain text")).toBeNull();
  });
});
