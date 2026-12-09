import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  CANONICAL_ROOT_MEMORY_FILENAME,
  LEGACY_ROOT_MEMORY_FILENAME,
  exactWorkspaceEntryExists,
  resolveCanonicalRootMemoryFile,
  resolveCanonicalRootMemoryPath,
  resolveLegacyRootMemoryPath,
  resolveRootMemoryRepairDir,
  shouldSkipRootMemoryAuxiliaryPath,
} from "./root-memory-files.js";

let workspaceDir: string;

beforeEach(async () => {
  workspaceDir = await fs.mkdtemp(path.join(os.tmpdir(), "root-memory-files-"));
});

afterEach(async () => {
  await fs.rm(workspaceDir, { recursive: true, force: true });
});

describe("root memory path resolvers", () => {
  it("exposes the expected file names", () => {
    expect(CANONICAL_ROOT_MEMORY_FILENAME).toBe("MEMORY.md");
    expect(LEGACY_ROOT_MEMORY_FILENAME).toBe("memory.md");
  });

  it("resolves canonical, legacy and repair paths under the workspace", () => {
    expect(resolveCanonicalRootMemoryPath(workspaceDir)).toBe(path.join(workspaceDir, "MEMORY.md"));
    expect(resolveLegacyRootMemoryPath(workspaceDir)).toBe(path.join(workspaceDir, "memory.md"));
    expect(resolveRootMemoryRepairDir(workspaceDir)).toBe(
      path.join(workspaceDir, ".openclaw-repair", "root-memory"),
    );
  });
});

describe("exactWorkspaceEntryExists", () => {
  it("returns true for an exact name match", async () => {
    await fs.writeFile(path.join(workspaceDir, "MEMORY.md"), "x");
    expect(await exactWorkspaceEntryExists(workspaceDir, "MEMORY.md")).toBe(true);
  });

  it("returns false when the entry is missing", async () => {
    expect(await exactWorkspaceEntryExists(workspaceDir, "MEMORY.md")).toBe(false);
  });

  it("reports a stored name only when it matches exactly", async () => {
    await fs.writeFile(path.join(workspaceDir, "memory.md"), "x");
    expect(await exactWorkspaceEntryExists(workspaceDir, "memory.md")).toBe(true);
    expect(await exactWorkspaceEntryExists(workspaceDir, "memory.md.bak")).toBe(false);
  });

  it("returns false when the directory does not exist", async () => {
    const missing = path.join(workspaceDir, "nope");
    expect(await exactWorkspaceEntryExists(missing, "MEMORY.md")).toBe(false);
  });
});

describe("resolveCanonicalRootMemoryFile", () => {
  it("returns the path for a regular MEMORY.md file", async () => {
    const file = path.join(workspaceDir, "MEMORY.md");
    await fs.writeFile(file, "hello");
    expect(await resolveCanonicalRootMemoryFile(workspaceDir)).toBe(file);
  });

  it("returns null when MEMORY.md is absent", async () => {
    expect(await resolveCanonicalRootMemoryFile(workspaceDir)).toBeNull();
  });

  it("ignores only the legacy memory.md", async () => {
    await fs.writeFile(path.join(workspaceDir, "memory.md"), "legacy");
    expect(await resolveCanonicalRootMemoryFile(workspaceDir)).toBeNull();
  });

  it("returns null when MEMORY.md is a symlink", async () => {
    const target = path.join(workspaceDir, "real.md");
    await fs.writeFile(target, "x");
    await fs.symlink(target, path.join(workspaceDir, "MEMORY.md"));
    expect(await resolveCanonicalRootMemoryFile(workspaceDir)).toBeNull();
  });

  it("returns null when MEMORY.md is a directory", async () => {
    await fs.mkdir(path.join(workspaceDir, "MEMORY.md"));
    expect(await resolveCanonicalRootMemoryFile(workspaceDir)).toBeNull();
  });

  it("returns null when the workspace does not exist", async () => {
    expect(await resolveCanonicalRootMemoryFile(path.join(workspaceDir, "missing"))).toBeNull();
  });
});

describe("shouldSkipRootMemoryAuxiliaryPath", () => {
  const skip = (rel: string) =>
    shouldSkipRootMemoryAuxiliaryPath({
      workspaceDir,
      absPath: path.join(workspaceDir, rel),
    });

  it("skips the legacy memory.md", () => {
    expect(skip("memory.md")).toBe(true);
  });

  it("skips the repair directory and its children", () => {
    expect(skip(".openclaw-repair/root-memory")).toBe(true);
    expect(skip(".openclaw-repair/root-memory/backup.md")).toBe(true);
    expect(skip(".openclaw-repair/root-memory/nested/a.md")).toBe(true);
  });

  it("does not skip the canonical MEMORY.md", () => {
    expect(skip("MEMORY.md")).toBe(false);
  });

  it("does not skip ordinary memory files or look-alike paths", () => {
    expect(skip("memory/notes.md")).toBe(false);
    expect(skip("sub/memory.md")).toBe(false);
    expect(skip(".openclaw-repair/other")).toBe(false);
    expect(skip(".openclaw-repair/root-memory-extra/a.md")).toBe(false);
  });

  it("does not skip paths outside the workspace", () => {
    expect(
      shouldSkipRootMemoryAuxiliaryPath({
        workspaceDir,
        absPath: path.join(path.dirname(workspaceDir), "memory.md"),
      }),
    ).toBe(false);
  });
});
