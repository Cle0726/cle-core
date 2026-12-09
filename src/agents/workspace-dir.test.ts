import path from "node:path";
import { describe, expect, it } from "vitest";
import { normalizeWorkspaceDir, resolveWorkspaceRoot } from "./workspace-dir.js";

describe("normalizeWorkspaceDir", () => {
  it("returns null for undefined, empty and whitespace input", () => {
    expect(normalizeWorkspaceDir(undefined)).toBeNull();
    expect(normalizeWorkspaceDir("")).toBeNull();
    expect(normalizeWorkspaceDir("   ")).toBeNull();
  });

  it("rejects the filesystem root", () => {
    expect(normalizeWorkspaceDir(path.parse(process.cwd()).root)).toBeNull();
  });

  it("trims and resolves relative paths against cwd", () => {
    expect(normalizeWorkspaceDir("  some/dir  ")).toBe(path.resolve("some/dir"));
  });

  it("keeps absolute paths and normalizes dot segments", () => {
    const abs = path.resolve(path.parse(process.cwd()).root, "tmp", "ws");
    expect(normalizeWorkspaceDir(abs)).toBe(abs);
    expect(normalizeWorkspaceDir(path.join(abs, "a", ".."))).toBe(abs);
  });

  it("expands a leading ~ to a non-root absolute path", () => {
    const result = normalizeWorkspaceDir("~/workspace");
    expect(result).not.toBeNull();
    expect(path.isAbsolute(result as string)).toBe(true);
    expect(result?.endsWith(path.join("", "workspace"))).toBe(true);
  });
});

describe("resolveWorkspaceRoot", () => {
  it("falls back to cwd when the input is missing or a filesystem root", () => {
    expect(resolveWorkspaceRoot()).toBe(process.cwd());
    expect(resolveWorkspaceRoot("  ")).toBe(process.cwd());
    expect(resolveWorkspaceRoot(path.parse(process.cwd()).root)).toBe(process.cwd());
  });

  it("uses the normalized workspace dir when valid", () => {
    expect(resolveWorkspaceRoot("rel/ws")).toBe(path.resolve("rel/ws"));
  });
});
