import { describe, expect, it } from "vitest";
import { FILE_REF_EXTENSIONS_WITH_TLD, isAutoLinkedFileRef } from "./auto-linked-file-ref.js";

describe("isAutoLinkedFileRef", () => {
  it("exposes the ambiguous file/TLD extensions", () => {
    expect(FILE_REF_EXTENSIONS_WITH_TLD.has("md")).toBe(true);
    expect(FILE_REF_EXTENSIONS_WITH_TLD.has("ts")).toBe(false);
  });

  it("detects autolinked bare file names", () => {
    expect(isAutoLinkedFileRef("http://README.md", "README.md")).toBe(true);
    expect(isAutoLinkedFileRef("https://script.SH", "script.SH")).toBe(true);
    expect(isAutoLinkedFileRef("https://docs/guide.md", "docs/guide.md")).toBe(true);
  });

  it("requires the label to equal the href without scheme", () => {
    expect(isAutoLinkedFileRef("https://README.md", "Read me")).toBe(false);
    expect(isAutoLinkedFileRef("https://a.md", "b.md")).toBe(false);
  });

  it("rejects non-file extensions and labels without an extension", () => {
    expect(isAutoLinkedFileRef("https://example.com", "example.com")).toBe(false);
    expect(isAutoLinkedFileRef("https://readme", "readme")).toBe(false);
    expect(isAutoLinkedFileRef("https://.md", ".md")).toBe(false);
  });

  it("rejects dotted host-like path segments", () => {
    expect(isAutoLinkedFileRef("https://example.com/a.md", "example.com/a.md")).toBe(false);
  });
});
