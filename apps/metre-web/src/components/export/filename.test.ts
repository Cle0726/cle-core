import { describe, expect, it } from "vitest";
import { sanitizeExportFilename } from "./filename.js";

function chr(code: number): string {
  return String.fromCharCode(code);
}

describe("sanitizeExportFilename", () => {
  it("leaves an already-safe name untouched aside from the extension join", () => {
    expect(sanitizeExportFilename("My Session", "md")).toBe("My Session.md");
  });

  it("strips a leading dot from the provided extension", () => {
    expect(sanitizeExportFilename("My Session", ".json")).toBe("My Session.json");
  });

  it("replaces illegal filesystem characters with spaces", () => {
    const raw = [
      "a", chr(47), "b", chr(92), "c", chr(58), "d", chr(42), "e",
      chr(63), "f", chr(34), "g", chr(60), "h", chr(62), "i", chr(124), "j",
    ].join("");
    const result = sanitizeExportFilename(raw, "md");
    expect(result).toBe("a b c d e f g h i j.md");
  });

  it("strips control characters", () => {
    const raw = "session" + chr(0) + "title" + chr(31);
    const result = sanitizeExportFilename(raw, "md");
    expect(result).toBe("session title.md");
  });

  it("collapses runs of whitespace into a single space", () => {
    expect(sanitizeExportFilename("a   b" + chr(9) + chr(9) + "c", "md")).toBe("a b c.md");
  });

  it("trims leading and trailing whitespace", () => {
    expect(sanitizeExportFilename("   padded title   ", "md")).toBe("padded title.md");
  });

  it("falls back to the default base name for an empty title", () => {
    expect(sanitizeExportFilename("", "md")).toBe("session.md");
  });

  it("falls back to the default base name when the title is all illegal characters", () => {
    const raw = [chr(47), chr(47), chr(47), chr(63), chr(63), chr(63)].join("");
    expect(sanitizeExportFilename(raw, "md")).toBe("session.md");
  });

  it("falls back to the default base name when the title is only whitespace", () => {
    expect(sanitizeExportFilename("    ", "md")).toBe("session.md");
  });

  it("truncates a very long base name to the maximum length", () => {
    const longTitle = "x".repeat(200);
    const result = sanitizeExportFilename(longTitle, "md");
    const [base, ext] = result.split(".");
    expect(base!.length).toBeLessThanOrEqual(80);
    expect(ext).toBe("md");
  });

  it("trims trailing whitespace exposed by truncation", () => {
    const longTitle = "x".repeat(79) + " " + "y".repeat(40);
    const result = sanitizeExportFilename(longTitle, "md");
    expect(result.endsWith(" .md")).toBe(false);
  });

  it("supports the json extension end to end", () => {
    expect(sanitizeExportFilename("Export", "json")).toBe("Export.json");
  });
});

it("keeps complete characters and the extension at the title limit", () => {
  const prefix = "字".repeat(78);
  expect(sanitizeExportFilename(prefix + " 🚀", ".json")).toBe(prefix + ".json");
  expect(sanitizeExportFilename(prefix + "🚀!", "md")).toBe(prefix + "🚀.md");
});

it.each(["md", "json"])("masks title credentials before removing URL delimiters in %s filenames", (ext) => {
  const token = "example" + "z".repeat(32);
  const filename = sanitizeExportFilename("日志?token=" + token, ext);
  expect(filename).not.toContain(token);
  expect(filename.startsWith("日志")).toBe(true);
  expect(filename.endsWith("." + ext)).toBe(true);
});

it("redacts before a long title is truncated", () => {
  const value = "example" + "y".repeat(20);
  expect(sanitizeExportFilename("a".repeat(64) + " sk-" + value, "md")).not.toContain("example");
});

describe("Windows device filenames", () => {
  it.each(["CON", "nul", "PrN.log", "AUX .backup", "com1", "LPT9.notes", "COM²", "LPT³"])(
    "avoids the reserved device stem %s even with another extension",
    (title) => {
      expect(sanitizeExportFilename(title, ".json")).toBe("session.json");
    },
  );

  it.each(["console", "com10", "lpt0", "report.nul", "辅助"])("keeps %s intact", (title) => {
    expect(sanitizeExportFilename(title, "md")).toBe(title + ".md");
  });
});

it("drops bidi formatting controls without removing ordinary RTL letters", () => {
  expect(sanitizeExportFilename("تقرير\u202Etxt\u202C", "md")).toBe("تقريرtxt.md");
  expect(sanitizeExportFilename("\u061C\u200E\u200F\u2066\u2067\u2068\u2069", "json")).toBe("session.json");
  expect(sanitizeExportFilename("CO\u202DN", "md")).toBe("session.md");
});

it.each([
  ["👩‍💻", 78],
  ["e\u0301", 79],
  ["🇨🇳", 78],
] as const)("drops the whole %s cluster when it crosses the 80-unit boundary", (cluster, count) => {
  const prefix = "x".repeat(count);
  expect(sanitizeExportFilename(prefix + cluster, ".md")).toBe(prefix + ".md");
  const fits = "x".repeat(80 - cluster.length) + cluster;
  expect(sanitizeExportFilename(fits + "!", "json")).toBe(fits + ".json");
});

it("falls back if even the first grapheme exceeds the limit", () => {
  expect(sanitizeExportFilename("e" + "\u0301".repeat(80), "md")).toBe("session.md");
});
