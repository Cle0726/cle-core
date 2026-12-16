// Link-understanding formatter tests cover empty outputs, blank bodies, and joining behavior.
import { describe, expect, it } from "vitest";
import { formatLinkUnderstandingBody } from "./format.js";

describe("formatLinkUnderstandingBody", () => {
  it("returns the body unchanged when there are no outputs", () => {
    expect(formatLinkUnderstandingBody({ body: "hello", outputs: [] })).toBe("hello");
  });

  it("returns an empty string when body is undefined and outputs are empty", () => {
    expect(formatLinkUnderstandingBody({ outputs: [] })).toBe("");
  });

  it("ignores blank outputs", () => {
    expect(formatLinkUnderstandingBody({ body: "hello", outputs: ["", "   "] })).toBe("hello");
  });

  it("joins outputs with newlines when body is missing or blank", () => {
    expect(formatLinkUnderstandingBody({ outputs: ["a", "b"] })).toBe("a\nb");
    expect(formatLinkUnderstandingBody({ body: "   ", outputs: ["a"] })).toBe("a");
  });

  it("appends outputs after a blank line and trims the base body", () => {
    expect(formatLinkUnderstandingBody({ body: "  hi \n", outputs: ["a", "b"] })).toBe(
      "hi\n\na\nb",
    );
  });
});
