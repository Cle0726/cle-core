// K8 §3.4: cross-platform process-group lifecycle for the Claude Code CLI.
//
// The gateway drives the official `claude` CLI over stdio. A single
// `child.kill()` only terminates the CLI leader; any grandchildren it spawned
// (shell helpers, MCP servers, long-running background commands) survive. T3
// solves this with `spawnClaudeProcessGroup` + a watchdog script. This module
// is the cle-core equivalent: it derives a platform-correct process group,
// installs an unref'd watchdog that outlives the gateway, and reaps the whole
// group on shutdown or crash.
//
// Guardrails:
//   - Never reads, stores, or forwards login information.
//   - Only numeric pids reach a kill command (no shell interpolation).
//   - POSIX: detached group leader + negative-pid kill.
//   - Windows: taskkill /T (and /F for forced kills) via an absolute System32
//     path, so no untrusted PATH entry can hijack the kill command.
import {
  spawn,
  spawnSync,
  type ChildProcess,
  type SpawnOptions,
  type SpawnSyncOptions,
} from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { resolveStateDir } from "../../config/paths.js";
import { getWindowsSystem32ExePath } from "../../infra/windows-install-roots.js";

export type ProcessSignal = "SIGTERM" | "SIGKILL";
export type Platform = NodeJS.Platform;

export type ReapCommand = { command: string; args: string[] };

export type SpawnSyncResult = { status: number | null; error?: Error & { code?: string } };
export type SpawnSyncImpl = (
  command: string,
  args: string[],
  options: SpawnSyncOptions,
) => SpawnSyncResult;

export type ReapOptions = {
  signal?: ProcessSignal;
  env?: NodeJS.ProcessEnv;
  platform?: Platform;
  spawnSyncImpl?: SpawnSyncImpl;
};

const PID = /^[1-9][0-9]*$/u;

export function resolveProcessGroupSpawnOptions(
  platform: Platform,
  options: SpawnOptions = {},
): SpawnOptions {
  const posix = platform !== "win32";
  return {
    ...options,
    detached: posix,
    // Windows npm installs the CLI as `claude.cmd`; spawn needs shell:true
    // there so PATHEXT resolves the shim. This preserves the pre-PR adapter
    // behavior. The reap/watchdog commands below stay shell-free.
    shell: platform === "win32",
    stdio: ["pipe", "pipe", "ignore"],
    windowsHide: true,
  };
}

export function buildReapCommand(
  platform: Platform,
  pid: number,
  signal: ProcessSignal = "SIGTERM",
  env: NodeJS.ProcessEnv = process.env,
): ReapCommand {
  if (!Number.isInteger(pid) || !PID.test(String(pid))) {
    throw new RangeError("process group leader pid must be a positive integer");
  }
  if (platform === "win32") {
    return {
      command: getWindowsSystem32ExePath("taskkill.exe", env),
      args: signal === "SIGKILL" ? ["/F", "/T", "/PID", String(pid)] : ["/T", "/PID", String(pid)],
    };
  }
  return { command: "kill", args: [`-${signal}`, "--", `-${pid}`] };
}

export async function reapProcessGroup(
  platform: Platform,
  pid: number,
  options: ReapOptions = {},
): Promise<void> {
  if (!Number.isInteger(pid) || !PID.test(String(pid))) {
    throw new RangeError("process group leader pid must be a positive integer");
  }
  const effectivePlatform = options.platform ?? platform;
  const { command, args } = buildReapCommand(effectivePlatform, pid, options.signal, options.env);
  const impl = options.spawnSyncImpl ?? (spawnSync as SpawnSyncImpl);
  const result = impl(command, args, {
    stdio: "ignore",
    windowsHide: true,
    shell: false,
  });
  // ESRCH means the group already exited naturally; that is success for a reap.
  if (result.error && (result.error as NodeJS.ErrnoException).code !== "ESRCH") {
    throw result.error;
  }
  // taskkill exits non-zero when the process is already gone; the watchdog
  // reaps are best-effort, so a non-zero status without an OS error is fine.
}

export function buildWatchdogScript(
  platform: Platform,
  pid: number,
  intervalMs: number,
  env: NodeJS.ProcessEnv = process.env,
): string {
  if (!Number.isInteger(intervalMs) || intervalMs < 1) {
    throw new RangeError("watchdog interval must be a positive integer");
  }
  const { command, args } = buildReapCommand(platform, pid, "SIGKILL", env);
  const quote = (value: string) => JSON.stringify(value);
  const sleepSeconds = Math.max(1, Math.ceil(intervalMs / 1000));
  if (platform === "win32") {
    return [
      "@echo off",
      `rem watchdog interval ${intervalMs}ms`,
      `:loop`,
      `timeout /t ${sleepSeconds} /nobreak >nul`,
      `${quote(command)} ${args.map(quote).join(" ")} >nul 2>&1`,
      "goto :loop",
      "",
    ].join("\r\n");
  }
  return [
    "#!/bin/sh",
    `# watchdog interval ${intervalMs}ms`,
    `while :; do`,
    `  sleep ${sleepSeconds}`,
    `  ${command} ${args.map(quote).join(" ")} >/dev/null 2>&1 || :`,
    "done",
    "",
  ].join("\n");
}

export type ClaudeProcessGroupOptions = {
  platform?: Platform;
  command: string;
  args: string[];
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  stateDir?: string;
  watchdogIntervalMs?: number;
  spawnImpl?: (...args: Parameters<typeof spawn>) => ChildProcess;
  spawnWatchdogImpl?: (
    command: string,
    args: string[],
    options: SpawnOptions,
  ) => Pick<ChildProcess, "unref" | "pid">;
  writeFileSyncImpl?: (path: string, data: string) => void;
  reapImpl?: (pid: number, signal?: ProcessSignal) => Promise<void>;
};

export class ClaudeProcessGroup {
  readonly platform: Platform;
  readonly options: ClaudeProcessGroupOptions;
  child: ChildProcess | null = null;
  watchdog: Pick<ChildProcess, "unref" | "pid"> | null = null;
  scriptPath: string | null = null;

  constructor(options: ClaudeProcessGroupOptions) {
    this.options = options;
    this.platform = options.platform ?? process.platform;
  }

  spawn(): ChildProcess {
    if (this.child) {
      return this.child;
    }
    const impl = this.options.spawnImpl ?? (spawn as ClaudeProcessGroupOptions["spawnImpl"]);
    const spawnOptions: SpawnOptions = {
      cwd: this.options.cwd,
      ...(this.options.env ? { env: this.options.env } : {}),
    };
    const child = impl!(
      this.options.command,
      this.options.args,
      resolveProcessGroupSpawnOptions(this.platform, spawnOptions) as SpawnOptions,
    );
    this.child = child;
    this.installWatchdog(child);
    return child;
  }

  private installWatchdog(child: ChildProcess): void {
    const pid = child.pid;
    if (!pid || !Number.isInteger(pid)) {
      return;
    }
    const interval = this.options.watchdogIntervalMs ?? 1000;
    const script = buildWatchdogScript(this.platform, pid, interval, this.options.env);
    const root = this.options.stateDir ?? resolveStateDir();
    const scriptPath = path.join(
      root,
      `claude-process-group-${pid}.${this.platform === "win32" ? "cmd" : "sh"}`,
    );
    const writeFile =
      this.options.writeFileSyncImpl ??
      ((file: string, data: string) => {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, data);
      });
    writeFile(scriptPath, script);
    this.scriptPath = scriptPath;
    const watchdogImpl =
      this.options.spawnWatchdogImpl ??
      ((command: string, args: string[], options: SpawnOptions) =>
        spawn(command, args, options) as Pick<ChildProcess, "unref" | "pid">);
    this.watchdog = watchdogImpl(
      this.platform === "win32" ? scriptPath : "/bin/sh",
      this.platform === "win32" ? [] : [scriptPath],
      {
        detached: true,
        stdio: "ignore",
        windowsHide: true,
      },
    );
    this.watchdog.unref();
  }

  async shutdown(signal: ProcessSignal = "SIGTERM"): Promise<void> {
    const child = this.child;
    this.child = null;
    if (!child) {
      return;
    }
    if (child.pid && Number.isInteger(child.pid)) {
      const reap =
        this.options.reapImpl ??
        ((pid: number, sig?: ProcessSignal) =>
          reapProcessGroup(this.platform, pid, {
            signal: sig,
            platform: this.platform,
            env: this.options.env,
          }));
      await reap(child.pid, signal);
    }
    try {
      child.kill?.(signal);
    } catch {
      /* already gone */
    }
    this.watchdog = null;
    this.scriptPath = null;
  }
}
