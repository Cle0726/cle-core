// Message content block tests cover safe object-block visiting.
import { describe, expect, it, vi } from "vitest";
import { visitObjectContentBlocks } from "./message-content-blocks.js";

describe("visitObjectContentBlocks", () => {
  it("visits only object blocks in order", () => {
    const seen: unknown[] = [];
    visitObjectContentBlocks(
      { content: [{ type: "text" }, null, "str", 3, { type: "image" }] },
      (block) => seen.push(block),
    );
    expect(seen).toEqual([{ type: "text" }, { type: "image" }]);
  });

  it.each([null, undefined, "text", 5, {}, { content: "text" }, { content: {} }])(
    "ignores non-array content for %j",
    (message) => {
      const visitor = vi.fn();
      visitObjectContentBlocks(message, visitor);
      expect(visitor).not.toHaveBeenCalled();
    },
  );
});
