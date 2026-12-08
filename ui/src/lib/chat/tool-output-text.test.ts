import { describe, expect, it } from "vitest";
import { extractToolCards, stripAnsiEscapes } from "./tool-cards.ts";
import { formatToolDetail, resolveToolDisplay } from "./tool-display.ts";

const ESC = String.fromCharCode(0x1b);
const BEL = String.fromCharCode(0x07);

describe("stripAnsiEscapes", () => {
  it("drops SGR colour codes", () => {
    expect(stripAnsiEscapes(`${ESC}[31mFAIL${ESC}[0m src/sum.test.ts`)).toBe(
      "FAIL src/sum.test.ts",
    );
    expect(stripAnsiEscapes(`${ESC}[1;32m✓${ESC}[39;22m ok`)).toBe("✓ ok");
  });

  it("drops cursor moves, OSC titles / links and lone ESC pairs", () => {
    expect(stripAnsiEscapes(`a${ESC}[2K${ESC}[1Gb`)).toBe("ab");
    expect(stripAnsiEscapes(`${ESC}]0;title${BEL}x`)).toBe("x");
    expect(stripAnsiEscapes(`${ESC}]8;;https://e.test${ESC}\\link${ESC}]8;;${ESC}\\`)).toBe("link");
    expect(stripAnsiEscapes(`${ESC}7saved${ESC}8`)).toBe("saved");
  });

  it("leaves plain text and bracket text untouched", () => {
    expect(stripAnsiEscapes("[31m literal [0m")).toBe("[31m literal [0m");
    expect(stripAnsiEscapes("")).toBe("");
    expect(stripAnsiEscapes(undefined)).toBeUndefined();
  });
});

describe("extractToolCards output text", () => {
  it("strips ANSI from a standalone toolResult message (history shape)", () => {
    const cards = extractToolCards({
      role: "toolResult",
      toolCallId: "exec-1",
      toolName: "exec",
      isError: true,
      content: `${ESC}[31mFAIL${ESC}[0m src/sum.test.ts\n  expected 3, received 4`,
    });
    expect(cards).toHaveLength(1);
    expect(cards[0]?.outputText).toBe("FAIL src/sum.test.ts\n  expected 3, received 4");
    expect(cards[0]?.outputText).not.toContain(ESC);
  });

  it("strips ANSI from tool_result content blocks paired with their call", () => {
    const cards = extractToolCards({
      role: "assistant",
      content: [
        { type: "toolCall", id: "exec-2", name: "exec", arguments: { command: "npm test" } },
        {
          type: "toolResult",
          id: "exec-2",
          name: "exec",
          content: [{ type: "text", text: `${ESC}[32mPASS${ESC}[0m all` }],
        },
      ],
    });
    expect(cards).toHaveLength(1);
    expect(cards[0]?.outputText).toBe("PASS all");
  });
});

describe("formatToolDetail", () => {
  it("shows only the command for exec, without the English summary or connector", () => {
    const detail = formatToolDetail(
      resolveToolDisplay({ name: "exec", args: { command: "npm test" } }),
    );
    expect(detail).toBeDefined();
    expect(detail).toContain("npm test");
    expect(detail).not.toMatch(/^with /);
    expect(detail).not.toContain("run tests");
  });

  it("never prefixes other tools' details with `with `", () => {
    const detail = formatToolDetail(
      resolveToolDisplay({ name: "read", args: { path: "/tmp/notes.md" } }),
    );
    expect(detail).toBeDefined();
    expect(detail).not.toMatch(/^with /);
    expect(detail).toContain("notes.md");
  });
});
