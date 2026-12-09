// Tool-content tests cover provider-shaped tool block detection and id/args resolution.
import { describe, expect, it } from "vitest";
import {
  isToolCallBlock,
  isToolCallContentType,
  isToolResultBlock,
  isToolResultContentType,
  resolveToolBlockArgs,
  resolveToolUseId,
} from "./tool-content.ts";

describe("isToolCallContentType", () => {
  it.each(["toolcall", "tool_call", "tooluse", "tool_use", "ToolCall", "TOOL_USE"])(
    "accepts %s",
    (value) => {
      expect(isToolCallContentType(value)).toBe(true);
    },
  );

  it.each(["toolresult", "text", "", "tool-call"])("rejects %s", (value) => {
    expect(isToolCallContentType(value)).toBe(false);
  });

  it("rejects non-string values", () => {
    expect(isToolCallContentType(undefined)).toBe(false);
    expect(isToolCallContentType(null)).toBe(false);
    expect(isToolCallContentType(42)).toBe(false);
  });
});

describe("isToolResultContentType", () => {
  it.each(["toolresult", "tool_result", "ToolResult", "TOOL_RESULT"])("accepts %s", (value) => {
    expect(isToolResultContentType(value)).toBe(true);
  });

  it.each(["toolcall", "tool_use", "text", ""])("rejects %s", (value) => {
    expect(isToolResultContentType(value)).toBe(false);
  });

  it("rejects non-string values", () => {
    expect(isToolResultContentType(undefined)).toBe(false);
    expect(isToolResultContentType({})).toBe(false);
  });
});

describe("block narrowing", () => {
  it("classifies blocks by their type field", () => {
    expect(isToolCallBlock({ type: "tool_use" })).toBe(true);
    expect(isToolCallBlock({ type: "tool_result" })).toBe(false);
    expect(isToolResultBlock({ type: "toolResult" })).toBe(true);
    expect(isToolResultBlock({ type: "toolCall" })).toBe(false);
    expect(isToolCallBlock({})).toBe(false);
    expect(isToolResultBlock({})).toBe(false);
  });
});

describe("resolveToolBlockArgs", () => {
  it("prefers args, then arguments, then input", () => {
    expect(resolveToolBlockArgs({ args: 1, arguments: 2, input: 3 })).toBe(1);
    expect(resolveToolBlockArgs({ arguments: 2, input: 3 })).toBe(2);
    expect(resolveToolBlockArgs({ input: 3 })).toBe(3);
  });

  it("returns undefined when no field is present", () => {
    expect(resolveToolBlockArgs({ type: "tool_use" })).toBeUndefined();
  });

  it("falls through only on null/undefined, not falsy values", () => {
    expect(resolveToolBlockArgs({ args: 0, input: 3 })).toBe(0);
    expect(resolveToolBlockArgs({ args: null, input: 3 })).toBe(3);
  });
});

describe("resolveToolUseId", () => {
  it.each(["id", "tool_call_id", "toolCallId", "tool_use_id", "toolUseId"])(
    "reads the %s field",
    (field) => {
      expect(resolveToolUseId({ [field]: "abc" })).toBe("abc");
    },
  );

  it("returns undefined when no id field is usable", () => {
    expect(resolveToolUseId({})).toBeUndefined();
    expect(resolveToolUseId({ id: "" })).toBeUndefined();
    expect(resolveToolUseId({ id: 5 })).toBeUndefined();
  });

  it("skips an empty earlier field and uses a later one", () => {
    expect(resolveToolUseId({ id: "", toolUseId: "late" })).toBe("late");
  });

  it("prefers the earlier field in declaration order", () => {
    expect(resolveToolUseId({ id: "first", tool_use_id: "second" })).toBe("first");
  });
});
