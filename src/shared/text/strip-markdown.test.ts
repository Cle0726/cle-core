import { describe, expect, it } from "vitest";
import { stripMarkdown } from "./strip-markdown.js";

describe("stripMarkdown", () => {
  it("removes bold, italic and strikethrough markers", () => {
    expect(stripMarkdown("**bold** and __bold2__")).toBe("bold and bold2");
    expect(stripMarkdown("*it* and _it2_")).toBe("it and it2");
    expect(stripMarkdown("~~gone~~")).toBe("gone");
  });

  it("keeps snake_case identifiers intact", () => {
    expect(stripMarkdown("use snake_case_name here")).toBe("use snake_case_name here");
  });

  it("removes heading, quote and inline code markers", () => {
    expect(stripMarkdown("## Title\n> quoted\n`code`")).toBe("Title\nquoted\ncode");
  });

  it("drops horizontal rules and collapses blank runs", () => {
    expect(stripMarkdown("a\n\n\n\n---\n\n\nb")).toBe("a\n\nb");
  });

  it("trims the result and passes plain text through", () => {
    expect(stripMarkdown("  plain text  ")).toBe("plain text");
    expect(stripMarkdown("")).toBe("");
  });
});
