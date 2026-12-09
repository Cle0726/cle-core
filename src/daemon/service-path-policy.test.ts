// Service PATH policy tests cover normalization and non-minimal detection.
import { describe, expect, it } from "vitest";
import { isNonMinimalServicePathEntry, normalizeServicePathEntry } from "./service-path-policy.js";

describe("service path policy", () => {
  it("lowercases and slash-normalizes win32 entries", () => {
    expect(normalizeServicePathEntry("C:\\Program Files\\Node", "win32")).toBe(
      "c:/program files/node",
    );
  });

  it("preserves case on posix", () => {
    expect(normalizeServicePathEntry("/usr/Local/bin", "linux")).toBe("/usr/Local/bin");
  });

  it.each([
    "/home/u/.nvm/versions/node/v20/bin",
    "/home/u/.fnm/bin",
    "/home/u/.local/share/fnm/x",
    "/home/u/.volta/bin",
    "/home/u/.asdf/shims",
    "/home/u/.local/share/pnpm/bin",
    "/opt/pnpm",
  ])("flags %s as non-minimal", (entry) => {
    expect(isNonMinimalServicePathEntry(entry, "linux")).toBe(true);
  });

  it("accepts system paths and never flags win32", () => {
    expect(isNonMinimalServicePathEntry("/usr/local/bin", "linux")).toBe(false);
    expect(isNonMinimalServicePathEntry("/home/u/.nvm/x", "win32")).toBe(false);
  });
});
