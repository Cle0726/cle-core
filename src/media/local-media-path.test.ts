// Local media path tests cover source classification and normalization.
import path from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { resolveLocalMediaPath } from "./local-media-path.js";

describe("resolveLocalMediaPath", () => {
  it("returns undefined for empty, remote and data sources", () => {
    expect(resolveLocalMediaPath("   ")).toBeUndefined();
    expect(resolveLocalMediaPath("https://example.com/a.png")).toBeUndefined();
    expect(resolveLocalMediaPath("data:image/png;base64,AAAA")).toBeUndefined();
    expect(resolveLocalMediaPath("DATA:text/plain,hi")).toBeUndefined();
  });

  it("returns undefined for relative paths", () => {
    expect(resolveLocalMediaPath("foo/bar.png")).toBeUndefined();
  });

  it("resolves absolute paths", () => {
    const abs = path.resolve("/tmp/media/a.png");
    expect(resolveLocalMediaPath(`  ${abs}  `)).toBe(abs);
  });

  it("resolves file URLs", () => {
    const abs = path.resolve("/tmp/media/b.png");
    expect(resolveLocalMediaPath(pathToFileURL(abs).href)).toBe(abs);
  });

  it("returns undefined for invalid file URLs", () => {
    expect(resolveLocalMediaPath("file://remote-host/share/a.png")).toBeUndefined();
  });
});
