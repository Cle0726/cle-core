// Tests for RegExp escaping helper.
import { describe, expect, it } from "vitest";
import { escapeRegExp } from "./regexp.js";

describe("escapeRegExp", () => {
  it("escapes all regex metacharacters", () => {
    expect(escapeRegExp(".*+?^${}()|[]\\")).toBe("\\.\\*\\+\\?\\^\\$\\{\\}\\(\\)\\|\\[\\]\\\\");
  });

  it("leaves plain text untouched", () => {
    expect(escapeRegExp("hello world 123")).toBe("hello world 123");
  });

  it("produces a pattern that matches the literal input", () => {
    const input = "a.b*c(d)";
    const pattern = new RegExp(`^${escapeRegExp(input)}$`);
    expect(pattern.test(input)).toBe(true);
    expect(pattern.test("aXb*c(d)")).toBe(false);
  });
});
