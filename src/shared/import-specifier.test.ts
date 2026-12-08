import { afterEach, describe, expect, it, vi } from "vitest";
import { toSafeImportPath } from "./import-specifier.js";

function mockPlatform(platform: NodeJS.Platform) {
  vi.spyOn(process, "platform", "get").mockReturnValue(platform);
}

describe("toSafeImportPath", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("returns specifiers unchanged on non-Windows platforms", () => {
    mockPlatform("linux");
    expect(toSafeImportPath("C:\\x\\y.js")).toBe("C:\\x\\y.js");
    expect(toSafeImportPath("/abs/y.js")).toBe("/abs/y.js");
  });

  it("converts absolute Windows paths to file URLs", () => {
    mockPlatform("win32");
    expect(toSafeImportPath("C:\\x\\y.js")).toBe("file:///C:/x/y.js");
  });

  it("keeps file URLs and bare specifiers on Windows", () => {
    mockPlatform("win32");
    expect(toSafeImportPath("file:///C:/x/y.js")).toBe("file:///C:/x/y.js");
    expect(toSafeImportPath("some-package")).toBe("some-package");
    expect(toSafeImportPath("./rel.js")).toBe("./rel.js");
  });
});
