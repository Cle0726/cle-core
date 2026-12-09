// Link-understanding formatter tests cover body composition and empty-output handling.
import { describe, expect, it } from "vitest";
import { formatLinkUnderstandingBody } from "./format.js";

describe("formatLinkUnderstandingBody", () => {
  it("returns the original body when there are no outputs", () => {
    expect(formatLinkUnderstandingBody({ body: "hello", outputs: [] })).toBe("hello");
  });

  it("returns an empty string when body is missing and outputs are empty", () => {
    expect(formatLinkUnderstandingBody({ outputs: [] })).toBe("");
  });

  it("ignores blank outputs", () => {
    expect(formatLinkUnderstandingBody({ body: "hi", outputs: ["", "   "] })).toBe("hi");
  });

  it("joins outputs with newlines when the body is empty", () => {
    expect(formatLinkUnderstandingBody({ body: "  ", outputs: ["a", "b"] })).toBe("a\nb");
    expect(formatLinkUnderstandingBody({ outputs: ["a"] })).toBe("a");
  });

  it("appends outputs after a blank line and trims the body", () => {
    expect(formatLinkUnderstandingBody({ body: "  see this  ", outputs: ["sum1", "sum2"] })).toBe(
      "see this\n\nsum1\nsum2",
    );
  });
});
