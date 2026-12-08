import os from "node:os";
import path from "node:path";
import { isMainThread, threadId } from "node:worker_threads";
import { describe, expect, it } from "vitest";
import { resolveStateDir } from "../config/paths.js";
import {
  resolveOpenClawStateSqliteDir,
  resolveOpenClawStateSqlitePath,
} from "./openclaw-state-db.paths.js";

describe("openclaw state db paths", () => {
  it("uses OPENCLAW_STATE_DIR when provided", () => {
    const env = { OPENCLAW_STATE_DIR: "/tmp/custom-state", VITEST: "1" } as NodeJS.ProcessEnv;
    expect(resolveOpenClawStateSqliteDir(env)).toBe(path.resolve("/tmp/custom-state", "state"));
    expect(resolveOpenClawStateSqlitePath(env)).toBe(
      path.resolve("/tmp/custom-state", "state", "openclaw.sqlite"),
    );
  });

  it("ignores a blank OPENCLAW_STATE_DIR under test and uses a worker-scoped tmp root", () => {
    const env = {
      OPENCLAW_STATE_DIR: "   ",
      VITEST: "1",
      VITEST_WORKER_ID: "3",
    } as NodeJS.ProcessEnv;
    expect(resolveOpenClawStateSqliteDir(env)).toBe(
      path.join(os.tmpdir(), "openclaw-test-state", `${process.pid}-3`, "state"),
    );
  });

  it("falls back to VITEST_POOL_ID and NODE_ENV=test", () => {
    const env = { NODE_ENV: "test", VITEST_POOL_ID: "7" } as NodeJS.ProcessEnv;
    expect(resolveOpenClawStateSqliteDir(env)).toBe(
      path.join(os.tmpdir(), "openclaw-test-state", `${process.pid}-7`, "state"),
    );
  });

  it("falls back to pid (plus thread id off the main thread) when the worker id is invalid", () => {
    const env = { VITEST: "1", VITEST_WORKER_ID: "not-a-number" } as NodeJS.ProcessEnv;
    const shard = isMainThread ? String(process.pid) : `${process.pid}-${threadId}`;
    expect(resolveOpenClawStateSqliteDir(env)).toBe(
      path.join(os.tmpdir(), "openclaw-test-state", shard, "state"),
    );
  });

  it("resolves under the home state dir outside tests", () => {
    const env = { HOME: "/home/tester", OPENCLAW_TEST_FAST: "1" } as NodeJS.ProcessEnv;
    const dir = resolveOpenClawStateSqliteDir(env);
    expect(dir).toBe(path.join(resolveStateDir(env), "state"));
    expect(dir.startsWith(path.join(os.tmpdir(), "openclaw-test-state"))).toBe(false);
  });
});
