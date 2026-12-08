import { describe, expect, it } from "vitest";
import { escapeRegExp } from "./regexp.js";

describe("escapeRegExp", () => {
  it("escapes regex metacharacters", () => {
    expect(escapeRegExp("a.b*c+d?e")).toBe("a\\.b\\*c\\+d\\?e");
    expect(escapeRegExp("^$|()[]{}\\")).toBe("\\^\\$\\|\\(\\)\\[\\]\\{\\}\\\\");
  });

  it("leaves plain text untouched", () => {
    expect(escapeRegExp("plain-text_123")).toBe("plain-text_123");
  });

  it("produces a pattern that matches the input literally", () => {
    const input = "v1.2*(beta)";
    expect(new RegExp(`^${escapeRegExp(input)}$`).test(input)).toBe(true);
    expect(new RegExp(`^${escapeRegExp(input)}$`).test("v1x2*(beta)")).toBe(false);
  });
});
