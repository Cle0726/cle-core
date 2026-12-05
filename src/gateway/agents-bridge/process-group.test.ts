import type { ChildProcess } from "node:child_process";
// K8 §3.4: cross-platform process-group spawn + orphan watchdog for the
// Claude Code adapter. TDD spec: every assertion here fails until the module
// and the adapter wiring land.
import { EventEmitter } from "node:events";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  buildReapCommand,
  buildWatchdogScript,
  ClaudeProcessGroup,
  resolveProcessGroupSpawnOptions,
  reapProcessGroup,
} from "./process-group.js";

function fakeChild(pid: number): ChildProcess {
  const child = new EventEmitter() as ChildProcess;
  Object.assign(child, { pid });
  return child;
}

describe("resolveProcessGroupSpawnOptions", () => {
  it("detaches on posix so the child becomes its own process-group leader", () => {
    const opts = resolveProcessGroupSpawnOptions("linux", { cwd: "/work" });
    expect(opts.detached).toBe(true);
    expect(opts.cwd).toBe("/work");
  });

  it("detaches on macOS too", () => {
    expect(resolveProcessGroupSpawnOptions("darwin", {}).detached).toBe(true);
  });

  it("keeps windowsHide on Windows and does not invent a posix-only detached group", () => {
    const opts = resolveProcessGroupSpawnOptions("win32", { windowsHide: true });
    expect(opts.windowsHide).toBe(true);
    expect(opts.detached).toBe(false);
  });

  it("keeps shell: true on win32 so the claude.cmd PATH shim resolves via PATHEXT", () => {
    // Regression: npm installs `claude` as claude.cmd on Windows. With
    // shell:false, spawn looks for the literal extensionless `claude` and
    // ENOENTs. The pre-PR adapter used shell: process.platform === "win32".
    expect(resolveProcessGroupSpawnOptions("win32", {}).shell).toBe(true);
    expect(resolveProcessGroupSpawnOptions("linux", {}).shell).toBe(false);
  });

  it("never lets the caller opt into a shell", () => {
    expect(resolveProcessGroupSpawnOptions("linux", { shell: true }).shell).toBe(false);
  });
});

describe("buildReapCommand", () => {
  it("uses a negative-pid process-group kill on posix", () => {
    const cmd = buildReapCommand("linux", 4242, "SIGTERM");
    expect(cmd).toEqual({ command: "kill", args: ["-SIGTERM", "--", "-4242"] });
  });

  it("uses taskkill /T on Windows", () => {
    const cmd = buildReapCommand("win32", 4242, "SIGTERM");
    expect(cmd.command).toMatch(/taskkill(?:\.exe)?$/i);
    expect(cmd.args).toEqual(["/T", "/PID", "4242"]);
  });

  it("escalates to /F for a forced Windows kill", () => {
    expect(buildReapCommand("win32", 4242, "SIGKILL").args).toEqual(["/F", "/T", "/PID", "4242"]);
  });

  it("rejects non-numeric pids so no arbitrary argument reaches a kill command", () => {
    expect(() => buildReapCommand("linux", Number.NaN, "SIGTERM")).toThrow();
    expect(() => buildReapCommand("win32", -1, "SIGTERM")).toThrow();
  });
});

describe("buildWatchdogScript", () => {
  it("writes a script that reaps the group after the parent exits", () => {
    const script = buildWatchdogScript("linux", 4242, 250);
    expect(script).toContain("4242");
    expect(script).toContain("250");
    expect(script).toMatch(/kill|taskkill/i);
  });
});

describe("reapProcessGroup", () => {
  it("calls the injected spawn with an absolute Windows taskkill path", async () => {
    const spawnSync = vi.fn(() => ({ status: 0, error: undefined }));
    await reapProcessGroup("win32", 4242, { signal: "SIGTERM", spawnSyncImpl: spawnSync as never });
    expect(spawnSync).toHaveBeenCalledTimes(1);
    const [command, args] = spawnSync.mock.calls[0] as [string, string[]];
    expect(path.isAbsolute(command)).toBe(true);
    expect(args).toEqual(["/T", "/PID", "4242"]);
  });

  it("swallows ESRCH (already gone) but surfaces other failures", async () => {
    const spawnSync = vi.fn(() => ({ status: 1, error: undefined }));
    await expect(
      reapProcessGroup("linux", 4242, { spawnSyncImpl: spawnSync as never }),
    ).resolves.toBeUndefined();
    const boom = Object.assign(new Error("boom"), { code: "EACCES" });
    await expect(
      reapProcessGroup("linux", 4242, {
        spawnSyncImpl: vi.fn(() => ({ status: 1, error: boom })) as never,
      }),
    ).rejects.toThrow();
  });
});

describe("ClaudeProcessGroup", () => {
  it("launches with platform-correct options and tracks the leader pid", () => {
    const spawn = vi.fn(() => fakeChild(4242));
    const group = new ClaudeProcessGroup({
      platform: "linux",
      command: "claude",
      args: ["-p"],
      spawnImpl: spawn as never,
      spawnWatchdogImpl: vi.fn(() => ({ unref: vi.fn(), pid: 1 })) as never,
      writeFileSyncImpl: vi.fn() as never,
      cwd: "/work",
    });
    const leader = group.spawn();
    expect(leader.pid).toBe(4242);
    expect(spawn).toHaveBeenCalledTimes(1);
    const call = spawn.mock.calls[0] as unknown as [string, string[], Record<string, unknown>];
    expect(call[2].detached).toBe(true);
  });

  it("starts a watchdog that outlives the gateway and reaps the whole group", () => {
    const writeFileSync = vi.fn();
    const spawn = vi.fn(() => fakeChild(4242));
    const unref = vi.fn();
    const watchdogSpawn = vi.fn(() => ({ unref, pid: 9999 }));
    const group = new ClaudeProcessGroup({
      platform: "linux",
      command: "claude",
      args: [],
      spawnImpl: spawn as never,
      spawnWatchdogImpl: watchdogSpawn as never,
      writeFileSyncImpl: writeFileSync as never,
      watchdogIntervalMs: 250,
      stateDir: "/state",
    });
    group.spawn();
    expect(writeFileSync).toHaveBeenCalledTimes(1);
    const [scriptPath, script] = writeFileSync.mock.calls[0] as [string, string];
    expect(path.isAbsolute(scriptPath)).toBe(true);
    expect(script).toContain("4242");
    expect(watchdogSpawn).toHaveBeenCalledTimes(1);
    expect(unref).toHaveBeenCalledTimes(1);
  });

  it("kills the whole group on shutdown, not just the leader", async () => {
    const reap = vi.fn(async () => undefined);
    const child = fakeChild(4242);
    const group = new ClaudeProcessGroup({
      platform: "win32",
      command: "claude",
      args: [],
      spawnImpl: vi.fn(() => child) as never,
      reapImpl: reap as never,
      spawnWatchdogImpl: vi.fn(() => ({ unref: vi.fn(), pid: 1 })) as never,
      writeFileSyncImpl: vi.fn() as never,
    });
    group.spawn();
    await group.shutdown("SIGTERM");
    expect(reap).toHaveBeenCalledWith(4242, "SIGTERM");
  });

  it("shutdown is idempotent and skips when no child was spawned", async () => {
    const reap = vi.fn(async () => undefined);
    const group = new ClaudeProcessGroup({
      platform: "linux",
      command: "claude",
      args: [],
      spawnImpl: vi.fn(() => fakeChild(4242)) as never,
      reapImpl: reap as never,
      spawnWatchdogImpl: vi.fn(() => ({ unref: vi.fn(), pid: 1 })) as never,
      writeFileSyncImpl: vi.fn() as never,
    });
    await group.shutdown("SIGTERM");
    expect(reap).not.toHaveBeenCalled();
    group.spawn();
    await group.shutdown("SIGTERM");
    await group.shutdown("SIGTERM");
    expect(reap).toHaveBeenCalledTimes(1);
  });
});
