// Trajectory runtime-file tests cover runtime trace discovery from session files.
import fs from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { withTempDir } from "../test-helpers/temp-dir.js";
import { resolveTrajectoryPointerFilePath } from "./paths.js";
import { isRegularNonSymlinkFile, resolveTrajectoryRuntimeFile } from "./runtime-file.js";

async function writePointer(sessionFile: string, body: unknown): Promise<void> {
  await fs.writeFile(
    resolveTrajectoryPointerFilePath(sessionFile),
    typeof body === "string" ? body : JSON.stringify(body),
  );
}

describe("isRegularNonSymlinkFile", () => {
  it("accepts a regular file", async () => {
    await withTempDir({ prefix: "traj-rf-" }, async (dir) => {
      const file = path.join(dir, "a.jsonl");
      await fs.writeFile(file, "x");
      expect(await isRegularNonSymlinkFile(file)).toBe(true);
    });
  });

  it("rejects a missing path", async () => {
    await withTempDir({ prefix: "traj-rf-" }, async (dir) => {
      expect(await isRegularNonSymlinkFile(path.join(dir, "missing"))).toBe(false);
    });
  });

  it("rejects a directory", async () => {
    await withTempDir({ prefix: "traj-rf-" }, async (dir) => {
      expect(await isRegularNonSymlinkFile(dir)).toBe(false);
    });
  });

  it("rejects a symlink to a regular file", async () => {
    await withTempDir({ prefix: "traj-rf-" }, async (dir) => {
      const target = path.join(dir, "t.jsonl");
      const link = path.join(dir, "l.jsonl");
      await fs.writeFile(target, "x");
      await fs.symlink(target, link);
      expect(await isRegularNonSymlinkFile(link)).toBe(false);
    });
  });
});

describe("resolveTrajectoryRuntimeFile", () => {
  it("returns an explicit runtimeFile without touching the filesystem", async () => {
    const result = await resolveTrajectoryRuntimeFile({
      runtimeFile: "/nowhere/x.jsonl",
      sessionFile: "/nowhere/s.jsonl",
      sessionId: "s1",
    });
    expect(result).toBe("/nowhere/x.jsonl");
  });

  it("finds the default sibling runtime file", async () => {
    await withTempDir({ prefix: "traj-rf-" }, async (dir) => {
      const sessionFile = path.join(dir, "s.jsonl");
      const sibling = path.join(dir, "s.trajectory.jsonl");
      await fs.writeFile(sibling, "x");
      expect(await resolveTrajectoryRuntimeFile({ sessionFile, sessionId: "s1" })).toBe(sibling);
    });
  });

  it("returns undefined when no candidate exists", async () => {
    await withTempDir({ prefix: "traj-rf-" }, async (dir) => {
      const sessionFile = path.join(dir, "s.jsonl");
      expect(await resolveTrajectoryRuntimeFile({ sessionFile, sessionId: "s1" })).toBeUndefined();
    });
  });

  it("follows a valid pointer to a runtime-dir file with the sanitized basename", async () => {
    await withTempDir({ prefix: "traj-rf-" }, async (dir) => {
      const sessionFile = path.join(dir, "s.jsonl");
      const runtimeDir = path.join(dir, "rt");
      await fs.mkdir(runtimeDir);
      const runtimeFile = path.join(runtimeDir, "sess_1.jsonl");
      await fs.writeFile(runtimeFile, "x");
      await writePointer(sessionFile, { sessionId: "sess/1", runtimeFile });
      expect(await resolveTrajectoryRuntimeFile({ sessionFile, sessionId: "sess/1" })).toBe(
        runtimeFile,
      );
    });
  });

  it("rejects a pointer for a different session", async () => {
    await withTempDir({ prefix: "traj-rf-" }, async (dir) => {
      const sessionFile = path.join(dir, "s.jsonl");
      const runtimeFile = path.join(dir, "s1.jsonl");
      await fs.writeFile(runtimeFile, "x");
      await writePointer(sessionFile, { sessionId: "other", runtimeFile });
      expect(await resolveTrajectoryRuntimeFile({ sessionFile, sessionId: "s1" })).toBeUndefined();
    });
  });

  it("rejects a pointer to an arbitrary basename", async () => {
    await withTempDir({ prefix: "traj-rf-" }, async (dir) => {
      const sessionFile = path.join(dir, "s.jsonl");
      const runtimeFile = path.join(dir, "evil.jsonl");
      await fs.writeFile(runtimeFile, "x");
      await writePointer(sessionFile, { sessionId: "s1", runtimeFile });
      expect(await resolveTrajectoryRuntimeFile({ sessionFile, sessionId: "s1" })).toBeUndefined();
    });
  });

  it("ignores malformed or non-object pointer files", async () => {
    await withTempDir({ prefix: "traj-rf-" }, async (dir) => {
      const sessionFile = path.join(dir, "s.jsonl");
      await writePointer(sessionFile, "not json");
      expect(await resolveTrajectoryRuntimeFile({ sessionFile, sessionId: "s1" })).toBeUndefined();
      await writePointer(sessionFile, "[1,2]");
      expect(await resolveTrajectoryRuntimeFile({ sessionFile, sessionId: "s1" })).toBeUndefined();
    });
  });

  it("ignores a pointer whose runtimeFile is not a string", async () => {
    await withTempDir({ prefix: "traj-rf-" }, async (dir) => {
      const sessionFile = path.join(dir, "s.jsonl");
      await writePointer(sessionFile, { sessionId: "s1", runtimeFile: 5 });
      expect(await resolveTrajectoryRuntimeFile({ sessionFile, sessionId: "s1" })).toBeUndefined();
    });
  });
});
