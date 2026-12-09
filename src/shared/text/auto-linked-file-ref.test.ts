// Auto-linked file ref tests cover which bare file names look like TLD false positives.
import { describe, expect, it } from "vitest";
import { FILE_REF_EXTENSIONS_WITH_TLD, isAutoLinkedFileRef } from "./auto-linked-file-ref.js";

describe("FILE_REF_EXTENSIONS_WITH_TLD", () => {
  it("includes file extensions that collide with TLDs", () => {
    for (const ext of ["md", "go", "py", "sh"]) {
      expect(FILE_REF_EXTENSIONS_WITH_TLD.has(ext)).toBe(true);
    }
    expect(FILE_REF_EXTENSIONS_WITH_TLD.has("com")).toBe(false);
  });
});

describe("isAutoLinkedFileRef", () => {
  it("detects hrefs the linker derived from a bare file name", () => {
    expect(isAutoLinkedFileRef("http://README.md", "README.md")).toBe(true);
    expect(isAutoLinkedFileRef("https://script.PY", "script.PY")).toBe(true);
    expect(isAutoLinkedFileRef("https://src/main.go", "src/main.go")).toBe(true);
  });

  it("requires the label to equal the scheme-stripped href", () => {
    expect(isAutoLinkedFileRef("https://README.md", "Readme")).toBe(false);
    expect(isAutoLinkedFileRef("https://a.md/x", "a.md")).toBe(false);
  });

  it("rejects non-file extensions and missing basenames", () => {
    expect(isAutoLinkedFileRef("https://example.com", "example.com")).toBe(false);
    expect(isAutoLinkedFileRef("https://.md", ".md")).toBe(false);
    expect(isAutoLinkedFileRef("https://noext", "noext")).toBe(false);
  });

  it("rejects dotted directory segments that look like hostnames", () => {
    expect(isAutoLinkedFileRef("https://example.com/readme.md", "example.com/readme.md")).toBe(
      false,
    );
  });
});
