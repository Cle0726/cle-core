// Import specifier tests cover Windows-only file URL conversion.
import { afterEach, describe, expect, it, vi } from "vitest";
import { toSafeImportPath } from "./import-specifier.js";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function setPlatform(value: NodeJS.Platform) {
  vi.spyOn(process, "platform", "get").mockReturnValue(value);
}

describe("toSafeImportPath", () => {
  it("returns specifiers unchanged on non-Windows platforms", () => {
    setPlatform("linux");
    expect(toSafeImportPath("C:\\x\\a.js")).toBe("C:\\x\\a.js");
    expect(toSafeImportPath("/a/b.js")).toBe("/a/b.js");
  });

  it("converts absolute Windows paths to file URLs", () => {
    setPlatform("win32");
    expect(toSafeImportPath("C:\\x\\a.js")).toBe("file:///C:/x/a.js");
  });

  it("keeps file URLs and relative or bare specifiers on Windows", () => {
    setPlatform("win32");
    expect(toSafeImportPath("file:///C:/x/a.js")).toBe("file:///C:/x/a.js");
    expect(toSafeImportPath("./a.js")).toBe("./a.js");
    expect(toSafeImportPath("pkg")).toBe("pkg");
  });
});
