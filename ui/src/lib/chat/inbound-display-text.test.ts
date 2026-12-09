// Control UI tests cover inbound display text stripping.
import { describe, expect, it } from "vitest";
import { stripInboundDisplayText } from "./inbound-display-text.ts";

describe("stripInboundDisplayText", () => {
  it("hides the caption-less media placeholder", () => {
    expect(stripInboundDisplayText("[User sent media without caption]")).toBe("");
    expect(stripInboundDisplayText("  [User sent media without caption]  \n")).toBe("");
  });

  it("keeps the placeholder when it is part of larger text", () => {
    const text = "see [User sent media without caption] here";
    expect(stripInboundDisplayText(text)).toBe(text);
  });

  it("passes plain user text through unchanged", () => {
    expect(stripInboundDisplayText("hello world")).toBe("hello world");
  });

  it("strips injected conversation metadata blocks", () => {
    const raw = [
      "Conversation info (untrusted metadata):",
      "```json",
      '{"chat_id":"1"}',
      "```",
      "",
      "actual question",
    ].join("\n");
    expect(stripInboundDisplayText(raw)).toBe("actual question");
  });
});
