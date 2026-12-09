// Tests promotion of standalone plain-text tool calls into provider-native blocks.
import { describe, expect, it } from "vitest";
import {
  extractStandalonePlainTextToolCallText,
  promoteStandalonePlainTextToolCallMessage,
} from "./promote.js";

const CALL = '[read]\n{"path":"a"}\n[/read]';
const createToolCallBlock = (
  block: { name: string; arguments: Record<string, unknown> },
  name: string,
) => ({
  type: "toolCall",
  name,
  arguments: block.arguments,
});
const base = { allowedToolNames: new Set(["read"]), createToolCallBlock };

describe("extractStandalonePlainTextToolCallText", () => {
  it("returns trimmed string content and joins text blocks", () => {
    expect(extractStandalonePlainTextToolCallText({ message: { content: "  hi  " } })).toBe("hi");
    expect(
      extractStandalonePlainTextToolCallText({
        message: {
          content: [
            { type: "text", text: "a" },
            { type: "text", text: "b" },
          ],
        },
      }),
    ).toBe("ab");
  });

  it("rejects non-objects, empty text, wrong role and stop reason", () => {
    expect(extractStandalonePlainTextToolCallText({ message: null })).toBeUndefined();
    expect(extractStandalonePlainTextToolCallText({ message: { content: "  " } })).toBeUndefined();
    expect(
      extractStandalonePlainTextToolCallText({
        message: { role: "user", content: "x" },
        requireAssistantRole: true,
      }),
    ).toBeUndefined();
    expect(
      extractStandalonePlainTextToolCallText({
        message: { content: "x", stopReason: "length" },
        allowedStopReasons: new Set(["stop"]),
      }),
    ).toBeUndefined();
  });

  it("rejects unknown non-text blocks unless allowed or retainable", () => {
    const message = { content: [{ type: "text", text: "x" }, { type: "thinking" }] };
    expect(extractStandalonePlainTextToolCallText({ message })).toBeUndefined();
    expect(extractStandalonePlainTextToolCallText({ message, allowOtherNonTextBlocks: true })).toBe(
      "x",
    );
    expect(
      extractStandalonePlainTextToolCallText({
        message,
        isRetainableNonTextBlock: (b) => b.type === "thinking",
      }),
    ).toBe("x");
  });
});

describe("promoteStandalonePlainTextToolCallMessage", () => {
  it("promotes string content and sets stopReason toolUse", () => {
    const result = promoteStandalonePlainTextToolCallMessage({
      ...base,
      message: { role: "assistant", content: CALL, stopReason: "stop" },
    });
    expect(result).toEqual({
      role: "assistant",
      content: [{ type: "toolCall", name: "read", arguments: { path: "a" } }],
      stopReason: "toolUse",
    });
  });

  it("promotes text blocks and keeps retainable blocks", () => {
    const thinking = { type: "thinking", text: "hm" };
    const result = promoteStandalonePlainTextToolCallMessage({
      ...base,
      isRetainableNonTextBlock: (b) => b.type === "thinking",
      message: { content: [thinking, { type: "text", text: CALL }] },
    });
    expect(result?.content).toEqual([
      thinking,
      { type: "toolCall", name: "read", arguments: { path: "a" } },
    ]);
  });

  it("joins text parts split across structural markers", () => {
    const result = promoteStandalonePlainTextToolCallMessage({
      ...base,
      message: {
        content: [
          { type: "text", text: "[read]" },
          { type: "text", text: '{"path":"a"}' },
          { type: "text", text: "\n[/read]" },
        ],
      },
    });
    expect(result?.stopReason).toBe("toolUse");
  });

  it("does not promote disallowed, unresolved or mixed content", () => {
    expect(
      promoteStandalonePlainTextToolCallMessage({
        ...base,
        allowedToolNames: new Set(),
        message: { content: CALL },
      }),
    ).toBeUndefined();
    expect(
      promoteStandalonePlainTextToolCallMessage({
        ...base,
        allowedToolNames: new Set(["exec"]),
        message: { content: CALL },
      }),
    ).toBeUndefined();
    expect(
      promoteStandalonePlainTextToolCallMessage({ ...base, message: { content: `hi\n${CALL}` } }),
    ).toBeUndefined();
    expect(
      promoteStandalonePlainTextToolCallMessage({
        ...base,
        message: { content: [{ type: "text", text: "just prose" }] },
      }),
    ).toBeUndefined();
    expect(
      promoteStandalonePlainTextToolCallMessage({
        ...base,
        message: { content: [{ type: "image" }, { type: "text", text: CALL }] },
      }),
    ).toBeUndefined();
  });

  it("honors role and stop reason gates and custom name resolvers", () => {
    expect(
      promoteStandalonePlainTextToolCallMessage({
        ...base,
        requireAssistantRole: true,
        message: { role: "user", content: CALL },
      }),
    ).toBeUndefined();
    expect(
      promoteStandalonePlainTextToolCallMessage({
        ...base,
        allowedStopReasons: new Set(["stop"]),
        message: { content: CALL, stopReason: "length" },
      }),
    ).toBeUndefined();
    const result = promoteStandalonePlainTextToolCallMessage({
      ...base,
      allowedToolNames: new Set(["Read"]),
      resolveToolName: (raw, allowed) => (allowed.has("Read") && raw === "read" ? "Read" : null),
      message: { content: CALL },
    });
    const content = result?.content as Array<{ name: string }> | undefined;
    expect(content?.[0]?.name).toBe("Read");
  });
});
