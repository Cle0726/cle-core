// Link-understanding formatter tests cover empty outputs, empty bodies, trimming, and entry normalization.
import { describe, expect, it } from "vitest";
import { formatLinkUnderstandingBody } from "./format.js";

describe("formatLinkUnderstandingBody", () => {
  it("returns the original body when there are no outputs", () => {
    expect(formatLinkUnderstandingBody({ body: "hello", outputs: [] })).toBe("hello");
  });

  it("returns an empty string when body is undefined and outputs are empty", () => {
    expect(formatLinkUnderstandingBody({ outputs: [] })).toBe("");
  });

  it("returns only the joined outputs when the body is empty or whitespace", () => {
    expect(formatLinkUnderstandingBody({ body: "   ", outputs: ["a", "b"] })).toBe("a\nb");
    expect(formatLinkUnderstandingBody({ outputs: ["a"] })).toBe("a");
  });

  it("appends outputs after a blank line and trims the base body", () => {
    expect(
      formatLinkUnderstandingBody({ body: "  see link  ", outputs: ["summary 1", "summary 2"] }),
    ).toBe("see link\n\nsummary 1\nsummary 2");
  });

  it("drops blank output entries", () => {
    expect(formatLinkUnderstandingBody({ body: "hi", outputs: ["", "  ", "ok"] })).toBe("hi\n\nok");
    expect(formatLinkUnderstandingBody({ body: "hi", outputs: ["", "  "] })).toBe("hi");
  });
});
