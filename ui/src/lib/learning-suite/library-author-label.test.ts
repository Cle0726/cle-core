import { describe, expect, it } from "vitest";
import { formatLibraryAuthorLabel } from "./library.ts";

describe("formatLibraryAuthorLabel", () => {
  it("trims the first author and discards the rest", () => {
    expect(formatLibraryAuthorLabel("  张三 , 李四 ")).toBe("张三");
  });

  it.each(["http", "https"])("drops a trailing %s URL", (protocol) => {
    expect(formatLibraryAuthorLabel(` 张三 ${protocol}://example.test/author`)).toBe("张三");
  });

  it("preserves the existing empty and numeric inputs", () => {
    expect(formatLibraryAuthorLabel(undefined)).toBe("");
    expect(formatLibraryAuthorLabel(null)).toBe("");
    expect(formatLibraryAuthorLabel(123)).toBe("123");
  });

  it("still caps long BMP author labels at 80 units", () => {
    expect(formatLibraryAuthorLabel(`${"甲".repeat(80)}乙`)).toBe("甲".repeat(80));
  });

  it("keeps a supplementary character that fits exactly", () => {
    const label = `${"甲".repeat(78)}𠮷`;
    expect(formatLibraryAuthorLabel(`${label}乙`)).toBe(label);
  });

  it.each(["𠮷", "😀"])("omits a %s that would be split at the cap", (character) => {
    const prefix = "甲".repeat(79);
    expect(formatLibraryAuthorLabel(`${prefix}${character}乙`)).toBe(prefix);
  });

  it("does not omit a character before a pair just beyond the cap", () => {
    const prefix = "甲".repeat(80);
    expect(formatLibraryAuthorLabel(`${prefix}𠮷`)).toBe(prefix);
  });
});
