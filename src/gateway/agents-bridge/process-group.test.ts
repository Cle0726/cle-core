import { spawn, type ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
// K8 §3.4: cross-platform process-group spawn + orphan watchdog for the
// Claude Code adapter. TDD spec: every assertion here fails until the module
// and the adapter wiring land.
import fs from "node:fs";
import os from "node:os";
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

function isAlive(pid: number | undefined): boolean {
  if (!pid || !Number.isInteger(pid)) {
    return false;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function waitFor(predicate: () => boolean, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() >= deadline) {
      throw new Error("timed out waiting for condition");
    }
    await sleep(25);
  }
}

function safeKillGroup(pid: number | undefined): void {
  if (!isAlive(pid)) {
    return;
  }
  try {
    process.kill(-(pid as number), "SIGKILL");
  } catch {
    /* already gone */
  }
  try {
    process.kill(pid as number, "SIGKILL");
  } catch {
    /* already gone */
  }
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

  it("monitors the parent on posix and reaps once with a portable -KILL group kill", () => {
    const script = buildWatchdogScript("darwin", 4242, 1000, process.env, 777);
    expect(script).toContain("# watchdog interval 1000ms parent=777 child=4242");
    expect(script).toContain("while kill -0 777 2>/dev/null; do");
    expect(script).toContain("if ! kill -0 4242 2>/dev/null; then");
    expect(script).toContain("kill -KILL -4242 >/dev/null 2>&1 || :");
    expect(script).not.toContain("-SIGKILL");
    expect(script).toContain('rm -f -- "$0" 2>/dev/null || :');
    expect(script).not.toContain("while :; do");
  });

  it("rejects a non-positive-integer parent pid", () => {
    expect(() => buildWatchdogScript("linux", 4242, 1000, process.env, 0)).toThrow(RangeError);
    expect(() => buildWatchdogScript("linux", 4242, 1000, process.env, -1)).toThrow(RangeError);
    expect(() => buildWatchdogScript("linux", 4242, 1000, process.env, 12.5)).toThrow(RangeError);
  });

  it("uses absolute System32 tools and reaps once on Windows", () => {
    const env = { SystemRoot: "C:\\Windows" };
    const script = buildWatchdogScript("win32", 4242, 250, env, 777);
    expect(script).toContain("rem watchdog interval 250ms parent=777 child=4242");
    expect(script).toContain('"C:\\Windows\\System32\\tasklist.exe"');
    expect(script).toContain('"C:\\Windows\\System32\\findstr.exe"');
    expect(script).toContain('"C:\\Windows\\System32\\ping.exe"');
    expect(script).not.toContain("C:\\\\Windows");
    expect(script).not.toMatch(/timeout\s+\/t/i);
    expect(script).toContain('/FI "PID eq 777"');
    expect(script).toContain('/FI "PID eq 4242"');
    expect(script).toContain("if errorlevel 1 goto :reap");
    expect(script).toContain("if errorlevel 1 goto :cleanup");
    expect(script).toContain('"C:\\Windows\\System32\\taskkill.exe" "/F" "/T" "/PID" "4242"');
    expect(script).toContain('del /f /q "%~f0" >nul 2>&1');
  });
});

describe("reapProcessGroup", () => {
  it("calls the injected spawn with an absolute Windows taskkill path", async () => {
    const spawnSync = vi.fn(() => ({ status: 0, error: undefined }));
    await reapProcessGroup("win32", 4242, {
      signal: "SIGTERM",
      env: { SystemRoot: "C:\\Windows" },
      spawnSyncImpl: spawnSync as never,
    });
    expect(spawnSync).toHaveBeenCalledTimes(1);
    const [command, args] = spawnSync.mock.calls[0] as unknown as [string, string[]];
    expect(path.win32.isAbsolute(command)).toBe(true);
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
  it("cleans up when watchdog startup emits an asynchronous error", async () => {
    const child = fakeChild(4242);
    child.kill = vi.fn(() => true);
    const watchdog = Object.assign(new EventEmitter(), {
      pid: 5555,
      unref: vi.fn(),
      kill: vi.fn(() => true),
    });
    const reap = vi.fn(async () => undefined);
    const unlink = vi.fn();
    const group = new ClaudeProcessGroup({
      platform: "linux",
      command: "claude",
      args: [],
      stateDir: "/state",
      spawnImpl: vi.fn(() => child) as never,
      writeFileSyncImpl: vi.fn(),
      unlinkSyncImpl: unlink,
      spawnWatchdogImpl: () => watchdog,
      reapImpl: reap,
    });
    group.spawn();
    expect(() => watchdog.emit("error", new Error("synthetic asynchronous failure"))).not.toThrow();
    expect(reap).toHaveBeenCalledWith(4242, "SIGKILL");
    expect(child.kill).toHaveBeenCalledWith("SIGKILL");
    await vi.waitFor(() =>
      expect(unlink).toHaveBeenCalledWith("/state/claude-process-group-4242.sh"),
    );
  });

  it("ignores a late watchdog error after normal shutdown", async () => {
    const watchdog = Object.assign(new EventEmitter(), {
      pid: 5555,
      unref: vi.fn(),
      kill: vi.fn(),
    });
    const reap = vi.fn(async () => undefined);
    const group = new ClaudeProcessGroup({
      platform: "linux",
      command: "claude",
      args: [],
      spawnImpl: vi.fn(() => fakeChild(4242)) as never,
      writeFileSyncImpl: vi.fn(),
      spawnWatchdogImpl: () => watchdog,
      reapImpl: reap,
    });
    group.spawn();
    await group.shutdown();
    expect(() => watchdog.emit("error", new Error("late failure"))).not.toThrow();
    expect(reap).toHaveBeenCalledTimes(1);
  });

  it("reaps a spawned child if watchdog installation fails", async () => {
    const child = fakeChild(4242);
    child.kill = vi.fn(() => true);
    const reap = vi.fn(async () => undefined);
    const error = new Error("watchdog write failed");
    const group = new ClaudeProcessGroup({
      platform: "linux",
      command: "claude",
      args: [],
      spawnImpl: vi.fn(() => child) as never,
      writeFileSyncImpl: vi.fn(() => {
        throw error;
      }),
      reapImpl: reap,
    });
    expect(() => group.spawn()).toThrow(error);
    expect(reap).toHaveBeenCalledWith(4242, "SIGKILL");
    expect(child.kill).toHaveBeenCalledWith("SIGKILL");
    expect(group.child).toBeNull();
  });

  it("removes the script when watchdog spawn fails even if reap fails", async () => {
    const child = fakeChild(4242);
    child.kill = vi.fn(() => true);
    const unlink = vi.fn();
    const error = new Error("watchdog spawn failed");
    const group = new ClaudeProcessGroup({
      platform: "linux",
      command: "claude",
      args: [],
      stateDir: "/state",
      spawnImpl: vi.fn(() => child) as never,
      writeFileSyncImpl: vi.fn(),
      unlinkSyncImpl: unlink,
      spawnWatchdogImpl: vi.fn(() => {
        throw error;
      }),
      reapImpl: vi.fn(async () => {
        throw new Error("reap failed");
      }),
    });
    expect(() => group.spawn()).toThrow(error);
    expect(child.kill).toHaveBeenCalledWith("SIGKILL");
    await vi.waitFor(() =>
      expect(unlink).toHaveBeenCalledWith("/state/claude-process-group-4242.sh"),
    );
  });

  it("launches with platform-correct options and tracks the leader pid", () => {
    const spawnImpl = vi.fn(() => fakeChild(4242));
    const group = new ClaudeProcessGroup({
      platform: "linux",
      command: "claude",
      args: ["-p"],
      spawnImpl: spawnImpl as never,
      spawnWatchdogImpl: vi.fn(() => ({ unref: vi.fn(), pid: 1 })) as never,
      writeFileSyncImpl: vi.fn() as never,
      cwd: "/work",
    });
    const leader = group.spawn();
    expect(leader.pid).toBe(4242);
    expect(spawnImpl).toHaveBeenCalledTimes(1);
    const call = spawnImpl.mock.calls[0] as unknown as [string, string[], Record<string, unknown>];
    expect(call[2].detached).toBe(true);
  });

  it("starts a watchdog that outlives the gateway and reaps the whole group", () => {
    const writeFileSync = vi.fn();
    const spawnImpl = vi.fn(() => fakeChild(4242));
    const unref = vi.fn();
    const watchdogSpawn = vi.fn(() => ({ unref, pid: 9999 }));
    const group = new ClaudeProcessGroup({
      platform: "linux",
      command: "claude",
      args: [],
      spawnImpl: spawnImpl as never,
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

  it("spawns the Windows watchdog through absolute cmd.exe with shell disabled", () => {
    const watchdogSpawn = vi.fn(() => ({ unref: vi.fn(), pid: 9999 }));
    const group = new ClaudeProcessGroup({
      platform: "win32",
      command: "claude",
      args: [],
      env: { SystemRoot: "C:\\Windows" },
      spawnImpl: vi.fn(() => fakeChild(4242)) as never,
      spawnWatchdogImpl: watchdogSpawn as never,
      writeFileSyncImpl: vi.fn() as never,
      stateDir: "C:\\state",
    });
    group.spawn();
    expect(watchdogSpawn).toHaveBeenCalledTimes(1);
    const [command, args, options] = watchdogSpawn.mock.calls[0] as unknown as [
      string,
      string[],
      Record<string, unknown>,
    ];
    expect(command).toBe("C:\\Windows\\System32\\cmd.exe");
    expect(args).toEqual(["/d", "/c", path.join("C:\\state", "claude-process-group-4242.cmd")]);
    expect(options).toMatchObject({
      detached: true,
      stdio: "ignore",
      windowsHide: true,
      shell: false,
    });
  });

  it("passes an explicit parentPid into the watchdog script", () => {
    const writeFileSync = vi.fn();
    const group = new ClaudeProcessGroup({
      platform: "linux",
      command: "claude",
      args: [],
      parentPid: 777,
      spawnImpl: vi.fn(() => fakeChild(4242)) as never,
      spawnWatchdogImpl: vi.fn(() => ({ unref: vi.fn(), pid: 9999 })) as never,
      writeFileSyncImpl: writeFileSync as never,
      stateDir: "/state",
    });
    group.spawn();
    const [, script] = writeFileSync.mock.calls[0] as [string, string];
    expect(script).toContain("parent=777 child=4242");
  });

  it("terminates the watchdog and unlinks the script on shutdown", async () => {
    const kill = vi.fn();
    const unlinkSync = vi.fn();
    const scriptPath = "/state/claude-process-group-4242.sh";
    const group = new ClaudeProcessGroup({
      platform: "linux",
      command: "claude",
      args: [],
      spawnImpl: vi.fn(() => fakeChild(4242)) as never,
      reapImpl: vi.fn(async () => undefined) as never,
      spawnWatchdogImpl: vi.fn(() => ({ unref: vi.fn(), pid: 9999, kill })) as never,
      writeFileSyncImpl: vi.fn() as never,
      unlinkSyncImpl: unlinkSync as never,
      stateDir: "/state",
    });
    group.spawn();
    await group.shutdown("SIGTERM");
    expect(kill).toHaveBeenCalledWith("SIGTERM");
    expect(unlinkSync).toHaveBeenCalledWith(scriptPath);
    expect(group.watchdog).toBeNull();
    expect(group.scriptPath).toBeNull();
  });
});

describe.skipIf(process.platform === "win32")("buildWatchdogScript posix integration", () => {
  it("terminates an isolated child after a real asynchronous watchdog spawn error", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cle-watchdog-async-fail-"));
    let child: ChildProcess | undefined;
    let exited: Promise<void> | undefined;
    const group = new ClaudeProcessGroup({
      command: process.execPath,
      args: ["-e", "setTimeout(() => {}, 10000)"],
      stateDir: dir,
      spawnImpl: ((command, args, options) => {
        child = spawn(command, args as string[], options);
        exited = new Promise((resolve) => {
          child?.once("exit", () => resolve());
        });
        return child;
      }) as typeof spawn,
      spawnWatchdogImpl: (_command, _args, options) =>
        spawn(path.join(dir, "missing-watchdog"), [], options),
    });
    try {
      group.spawn();
      await Promise.race([
        exited,
        sleep(2000).then(() => {
          throw new Error("child did not exit");
        }),
      ]);
      expect(isAlive(child?.pid)).toBe(false);
      await waitFor(() => fs.readdirSync(dir).length === 0, 2000);
    } finally {
      await group.shutdown().catch(() => undefined);
      safeKillGroup(child?.pid);
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("terminates a real isolated child when watchdog startup throws", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cle-watchdog-start-fail-"));
    let child: ChildProcess | undefined;
    let exited: Promise<void> | undefined;
    const group = new ClaudeProcessGroup({
      command: process.execPath,
      args: ["-e", "setTimeout(() => {}, 10000)"],
      stateDir: dir,
      spawnImpl: ((command, args, options) => {
        child = spawn(command, args as string[], options);
        exited = new Promise((resolve) => {
          child?.once("exit", () => resolve());
        });
        return child;
      }) as typeof spawn,
      spawnWatchdogImpl: () => {
        throw new Error("synthetic watchdog failure");
      },
    });
    try {
      expect(() => group.spawn()).toThrow("synthetic watchdog failure");
      await Promise.race([
        exited,
        sleep(2000).then(() => {
          throw new Error("child did not exit");
        }),
      ]);
      expect(isAlive(child?.pid)).toBe(false);
      await waitFor(() => fs.readdirSync(dir).length === 0, 2000);
    } finally {
      safeKillGroup(child?.pid);
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("leaves a live child's group alone while the parent is alive", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cle-watchdog-alive-"));
    const child = spawn(process.execPath, ["-e", "setTimeout(() => {}, 5000)"], {
      detached: true,
      stdio: "ignore",
    });
    const scriptPath = path.join(dir, "watchdog.sh");
    let watchdog: ChildProcess | null = null;
    try {
      expect(child.pid).toBeGreaterThan(0);
      fs.writeFileSync(
        scriptPath,
        buildWatchdogScript(process.platform, child.pid as number, 1000, process.env, process.pid),
      );
      watchdog = spawn("/bin/sh", [scriptPath], { detached: true, stdio: "ignore" });
      watchdog.unref();
      await sleep(1200);
      expect(isAlive(child.pid)).toBe(true);
      expect(fs.existsSync(scriptPath)).toBe(true);
    } finally {
      safeKillGroup(watchdog?.pid);
      safeKillGroup(child.pid);
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("reaps the child's group and removes itself once the parent is gone", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cle-watchdog-reap-"));
    const child = spawn(process.execPath, ["-e", "setTimeout(() => {}, 10000)"], {
      detached: true,
      stdio: "ignore",
    });
    const parent = spawn(process.execPath, ["-e", "setTimeout(() => {}, 100)"], {
      stdio: "ignore",
    });
    const scriptPath = path.join(dir, "watchdog.sh");
    let watchdog: ChildProcess | null = null;
    try {
      expect(child.pid).toBeGreaterThan(0);
      expect(parent.pid).toBeGreaterThan(0);
      await waitFor(() => !isAlive(parent.pid), 2000);
      fs.writeFileSync(
        scriptPath,
        buildWatchdogScript(
          process.platform,
          child.pid as number,
          1000,
          process.env,
          parent.pid as number,
        ),
      );
      watchdog = spawn("/bin/sh", [scriptPath], { detached: true, stdio: "ignore" });
      watchdog.unref();
      await waitFor(() => !isAlive(child.pid), 2000);
      expect(isAlive(child.pid)).toBe(false);
      expect(fs.existsSync(scriptPath)).toBe(false);
    } finally {
      safeKillGroup(watchdog?.pid);
      safeKillGroup(child.pid);
      safeKillGroup(parent.pid);
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
