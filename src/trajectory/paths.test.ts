// Trajectory path tests cover filename scrubbing and storage path resolution.
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  resolveTrajectoryFilePath,
  resolveTrajectoryPointerFilePath,
  resolveTrajectoryPointerOpenFlags,
  safeTrajectorySessionFileName,
} from "./paths.js";

describe("safeTrajectorySessionFileName", () => {
  it("keeps safe characters unchanged", () => {
    expect(safeTrajectorySessionFileName("abc_DEF-123")).toBe("abc_DEF-123");
  });

  it("replaces unsafe characters with underscores", () => {
    expect(safeTrajectorySessionFileName("a/b\\c d.e")).toBe("a_b_c_d_e");
  });

  it("truncates to 120 characters", () => {
    expect(safeTrajectorySessionFileName("a".repeat(200))).toHaveLength(120);
  });

  it("falls back to 'session' when nothing alphanumeric remains", () => {
    expect(safeTrajectorySessionFileName("")).toBe("session");
    expect(safeTrajectorySessionFileName("../..")).toBe("session");
    expect(safeTrajectorySessionFileName("___---")).toBe("session");
  });
});

describe("resolveTrajectoryPointerOpenFlags", () => {
  it("combines create, truncate and write-only flags", () => {
    const flags = resolveTrajectoryPointerOpenFlags({ O_CREAT: 1, O_TRUNC: 2, O_WRONLY: 4 });
    expect(flags).toBe(7);
  });

  it("adds O_NOFOLLOW when the platform provides it", () => {
    const flags = resolveTrajectoryPointerOpenFlags({
      O_CREAT: 1,
      O_TRUNC: 2,
      O_WRONLY: 4,
      O_NOFOLLOW: 8,
    });
    expect(flags).toBe(15);
  });

  it("ignores a non-numeric O_NOFOLLOW", () => {
    const flags = resolveTrajectoryPointerOpenFlags({
      O_CREAT: 1,
      O_TRUNC: 2,
      O_WRONLY: 4,
      O_NOFOLLOW: undefined,
    });
    expect(flags).toBe(7);
  });

  it("defaults to the real fs constants", () => {
    const flags = resolveTrajectoryPointerOpenFlags();
    expect(flags & fs.constants.O_CREAT).toBe(fs.constants.O_CREAT);
    expect(flags & fs.constants.O_TRUNC).toBe(fs.constants.O_TRUNC);
    expect(flags & fs.constants.O_WRONLY).toBe(fs.constants.O_WRONLY);
  });
});

describe("resolveTrajectoryFilePath", () => {
  it("places the file inside OPENCLAW_TRAJECTORY_DIR when set", () => {
    const dir = path.resolve("/tmp/traj-dir");
    const result = resolveTrajectoryFilePath({
      env: { OPENCLAW_TRAJECTORY_DIR: dir },
      sessionFile: "/sessions/a.jsonl",
      sessionId: "sess/1",
    });
    expect(result).toBe(path.join(dir, "sess_1.jsonl"));
  });

  it("ignores a blank directory override", () => {
    const result = resolveTrajectoryFilePath({
      env: { OPENCLAW_TRAJECTORY_DIR: "   " },
      sessionFile: "/sessions/a.jsonl",
      sessionId: "s1",
    });
    expect(result).toBe("/sessions/a.trajectory.jsonl");
  });

  it("neutralises traversal in the session id under the override dir", () => {
    const dir = path.resolve("/tmp/traj-dir");
    const result = resolveTrajectoryFilePath({
      env: { OPENCLAW_TRAJECTORY_DIR: dir },
      sessionId: "../../etc/passwd",
    });
    expect(path.dirname(result)).toBe(dir);
  });

  it("falls back to cwd when there is no session file", () => {
    const result = resolveTrajectoryFilePath({ env: {}, sessionId: "s/1" });
    expect(result).toBe(path.join(process.cwd(), "s_1.trajectory.jsonl"));
  });

  it("swaps the .jsonl suffix for .trajectory.jsonl", () => {
    const result = resolveTrajectoryFilePath({
      env: {},
      sessionFile: "/sessions/a.jsonl",
      sessionId: "s1",
    });
    expect(result).toBe("/sessions/a.trajectory.jsonl");
  });

  it("appends .trajectory.jsonl when the session file has another extension", () => {
    const result = resolveTrajectoryFilePath({
      env: {},
      sessionFile: "/sessions/a.log",
      sessionId: "s1",
    });
    expect(result).toBe("/sessions/a.log.trajectory.jsonl");
  });
});

describe("resolveTrajectoryPointerFilePath", () => {
  it("swaps the .jsonl suffix for .trajectory-path.json", () => {
    expect(resolveTrajectoryPointerFilePath("/s/a.jsonl")).toBe("/s/a.trajectory-path.json");
  });

  it("appends the pointer suffix for other extensions", () => {
    expect(resolveTrajectoryPointerFilePath("/s/a.log")).toBe("/s/a.log.trajectory-path.json");
  });
});
