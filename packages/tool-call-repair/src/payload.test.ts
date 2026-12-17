// Tests standalone plain-text tool-call parsing and stripping.
import { describe, expect, it } from "vitest";
import { parseStandalonePlainTextToolCallBlocks, stripPlainTextToolCallBlocks } from "./payload.js";

describe("parseStandalonePlainTextToolCallBlocks", () => {
  it("parses a bracketed call with a named closing tag", () => {
    const text = '[read]\n{"path":"a.txt"}\n[/read]';
    const blocks = parseStandalonePlainTextToolCallBlocks(text);
    expect(blocks).toHaveLength(1);
    expect(blocks?.[0]).toMatchObject({
      name: "read",
      arguments: { path: "a.txt" },
      start: 0,
      end: text.length,
      raw: text,
    });
  });

  it("accepts the END_TOOL_REQUEST closing marker", () => {
    const blocks = parseStandalonePlainTextToolCallBlocks(
      '[exec]\n{"cmd":"ls"}\n[END_TOOL_REQUEST]',
    );
    expect(blocks?.[0]?.name).toBe("exec");
    expect(blocks?.[0]?.arguments).toEqual({ cmd: "ls" });
  });

  it("rejects a bracketed call without a closing tag", () => {
    expect(parseStandalonePlainTextToolCallBlocks('[read]\n{"path":"a"}')).toBeNull();
  });

  it("parses the [tool:name] form without requiring a close", () => {
    const blocks = parseStandalonePlainTextToolCallBlocks('[tool:read] {"path":"b"}');
    expect(blocks?.[0]).toMatchObject({ name: "read", arguments: { path: "b" } });
  });

  it("parses Harmony commentary calls", () => {
    const blocks = parseStandalonePlainTextToolCallBlocks('commentary to=read code {"path":"c"}');
    expect(blocks?.[0]).toMatchObject({ name: "read", arguments: { path: "c" } });
    // Dots are not valid plain-text tool-name characters, so the name is cut short.
    expect(
      parseStandalonePlainTextToolCallBlocks('commentary to=functions.read code {"path":"c"}'),
    ).toBeNull();
  });

  it("parses multiple consecutive blocks", () => {
    const text = '[a]\n{"x":1}\n[/a]\n[b]\n{"y":2}\n[/b]';
    const blocks = parseStandalonePlainTextToolCallBlocks(text);
    expect(blocks?.map((b) => b.name)).toEqual(["a", "b"]);
  });

  it("returns null for trailing prose, empty text and non-object payloads", () => {
    expect(parseStandalonePlainTextToolCallBlocks('[a]\n{"x":1}\n[/a]\nthanks')).toBeNull();
    expect(parseStandalonePlainTextToolCallBlocks("")).toBeNull();
    expect(parseStandalonePlainTextToolCallBlocks("[a]\n[1,2]\n[/a]")).toBeNull();
    expect(parseStandalonePlainTextToolCallBlocks("[a]\n{bad}\n[/a]")).toBeNull();
  });

  it("honors the allowlist and payload size limit", () => {
    const text = '[read]\n{"path":"a"}\n[/read]';
    expect(parseStandalonePlainTextToolCallBlocks(text, { allowedToolNames: ["exec"] })).toBeNull();
    expect(
      parseStandalonePlainTextToolCallBlocks(text, { allowedToolNames: ["read"] }),
    ).toHaveLength(1);
    expect(parseStandalonePlainTextToolCallBlocks(text, { maxPayloadBytes: 3 })).toBeNull();
  });

  it("parses XML-ish function calls with parameters", () => {
    const text = "<function=read>\n<parameter=path>a.txt</parameter>\n</function>";
    const blocks = parseStandalonePlainTextToolCallBlocks(text);
    expect(blocks?.[0]).toMatchObject({ name: "read", arguments: { path: "a.txt" } });
  });
});

describe("stripPlainTextToolCallBlocks", () => {
  it("returns text without candidate markers unchanged", () => {
    expect(stripPlainTextToolCallBlocks("")).toBe("");
    expect(stripPlainTextToolCallBlocks("plain text")).toBe("plain text");
  });

  it("removes a full-line block and keeps surrounding prose", () => {
    const text = 'before\n[read]\n{"path":"a"}\n[/read]\nafter';
    expect(stripPlainTextToolCallBlocks(text)).toBe("before\nafter");
  });

  it("keeps inline bracket text that is not a call", () => {
    const text = "see [read] docs inline";
    expect(stripPlainTextToolCallBlocks(text)).toBe(text);
  });
});
