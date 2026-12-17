// Tests for lightweight markdown stripping.
import { describe, expect, it } from "vitest";
import { stripMarkdown } from "./strip-markdown.js";

describe("stripMarkdown", () => {
  it("removes bold, italic and strikethrough markers", () => {
    expect(stripMarkdown("**bold** and __bold2__")).toBe("bold and bold2");
    expect(stripMarkdown("*it* and _it2_")).toBe("it and it2");
    expect(stripMarkdown("~~gone~~")).toBe("gone");
  });

  it("keeps underscores inside words", () => {
    expect(stripMarkdown("snake_case_name")).toBe("snake_case_name");
  });

  it("removes heading, quote and rule markers", () => {
    expect(stripMarkdown("# Title\n## Sub")).toBe("Title\nSub");
    expect(stripMarkdown("> quoted")).toBe("quoted");
    expect(stripMarkdown("a\n---\nb")).toBe("a\n\nb");
  });

  it("unwraps inline code", () => {
    expect(stripMarkdown("run `pnpm test` now")).toBe("run pnpm test now");
  });

  it("collapses 3+ newlines and trims", () => {
    expect(stripMarkdown("\n\na\n\n\n\nb\n\n")).toBe("a\n\nb");
  });
});
