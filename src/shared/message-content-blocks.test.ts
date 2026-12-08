import { describe, expect, it, vi } from "vitest";
import { visitObjectContentBlocks } from "./message-content-blocks.js";

describe("visitObjectContentBlocks", () => {
  it("visits only object blocks in order", () => {
    const visitor = vi.fn();
    visitObjectContentBlocks(
      { content: [{ type: "text" }, null, "str", 3, { type: "tool" }] },
      visitor,
    );
    expect(visitor.mock.calls.map(([block]) => block)).toEqual([
      { type: "text" },
      { type: "tool" },
    ]);
  });

  it("ignores messages without array content", () => {
    const visitor = vi.fn();
    visitObjectContentBlocks(null, visitor);
    visitObjectContentBlocks("text", visitor);
    visitObjectContentBlocks({}, visitor);
    visitObjectContentBlocks({ content: "plain" }, visitor);
    expect(visitor).not.toHaveBeenCalled();
  });
});
