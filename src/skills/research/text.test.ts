// Research text tests cover transcript text extraction and whitespace compaction.
import { describe, expect, it } from "vitest";
import { compactWhitespace, extractTranscriptText } from "./text.js";

describe("skills/research/text", () => {
  it("extracts string content and trims it", () => {
    expect(extractTranscriptText([{ role: "user", content: "  hello  " }])).toEqual([
      { role: "user", text: "hello" },
    ]);
  });

  it("joins typed text blocks and ignores other block types", () => {
    const result = extractTranscriptText([
      {
        role: "assistant",
        content: [
          { type: "text", text: "one" },
          { type: "tool_use", text: "skipped" },
          { type: "output_text", text: { value: "two" } },
          { type: "input_text", text: 42 },
        ],
      },
    ]);
    expect(result).toEqual([{ role: "assistant", text: "one\ntwo" }]);
  });

  it("accepts a single typed block as content", () => {
    expect(
      extractTranscriptText([{ role: "assistant", content: { type: "text", text: "solo" } }]),
    ).toEqual([{ role: "assistant", text: "solo" }]);
  });

  it("skips malformed, role-less and empty messages", () => {
    expect(
      extractTranscriptText([
        null,
        "str",
        { content: "no role" },
        { role: 1, content: "bad role" },
        { role: "user", content: "   " },
        { role: "user" },
      ]),
    ).toEqual([]);
  });

  it("compacts whitespace", () => {
    expect(compactWhitespace("  a \n\t b   c  ")).toBe("a b c");
    expect(compactWhitespace("")).toBe("");
  });
});
