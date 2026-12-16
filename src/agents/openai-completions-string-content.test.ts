/** Tests OpenAI Chat Completions string-content compatibility helpers. */
import { describe, expect, it } from "vitest";
import {
  flattenCompletionMessagesToStringContent,
  stripCompletionMessagesToRoleContent,
} from "./openai-completions-string-content.js";

describe("flattenCompletionMessagesToStringContent", () => {
  it("joins text-only block arrays with newlines", () => {
    const out = flattenCompletionMessagesToStringContent([
      {
        role: "user",
        content: [
          { type: "text", text: "a" },
          { type: "text", text: "b" },
        ],
      },
    ]);
    expect(out).toEqual([{ role: "user", content: "a\nb" }]);
  });

  it("keeps arrays containing non-text or malformed blocks", () => {
    const mixed = {
      role: "user",
      content: [
        { type: "text", text: "a" },
        { type: "image_url", image_url: { url: "x" } },
      ],
    };
    const badText = { role: "user", content: [{ type: "text", text: 1 }] };
    const nullItem = { role: "user", content: [null] };
    const out = flattenCompletionMessagesToStringContent([mixed, badText, nullItem]);
    expect(out[0]).toBe(mixed);
    expect(out[1]).toBe(badText);
    expect(out[2]).toBe(nullItem);
  });

  it("passes through string content and non-object messages unchanged", () => {
    const msg = { role: "user", content: "hi" };
    const out = flattenCompletionMessagesToStringContent([msg, null, "x", 3]);
    expect(out[0]).toBe(msg);
    expect(out.slice(1)).toEqual([null, "x", 3]);
  });

  it("flattens an empty array to an empty string and preserves other fields", () => {
    const out = flattenCompletionMessagesToStringContent([
      { role: "tool", tool_call_id: "t1", content: [] },
    ]);
    expect(out).toEqual([{ role: "tool", tool_call_id: "t1", content: "" }]);
  });

  it("does not mutate the input", () => {
    const input = [{ role: "user", content: [{ type: "text", text: "a" }] }];
    flattenCompletionMessagesToStringContent(input);
    expect(input[0].content).toEqual([{ type: "text", text: "a" }]);
  });
});

describe("stripCompletionMessagesToRoleContent", () => {
  it("keeps only role and content", () => {
    const out = stripCompletionMessagesToRoleContent([
      { role: "assistant", content: "x", name: "n", tool_calls: [] },
    ]);
    expect(out).toEqual([{ role: "assistant", content: "x" }]);
  });

  it("omits missing fields but keeps explicit undefined/null content", () => {
    const out = stripCompletionMessagesToRoleContent([{ role: "assistant" }, { content: null }]);
    expect(out[0]).toEqual({ role: "assistant" });
    expect(Object.hasOwn(out[0] as object, "content")).toBe(false);
    expect(out[1]).toEqual({ content: null });
  });

  it("passes through null, primitives and arrays", () => {
    const arr = [1];
    const out = stripCompletionMessagesToRoleContent([null, "s", arr]);
    expect(out[0]).toBeNull();
    expect(out[1]).toBe("s");
    expect(out[2]).toBe(arr);
  });
});
