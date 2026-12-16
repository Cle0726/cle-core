/**
 * K8-2 §2/§3: local availability probing for the three external coding agents.
 *
 * Security invariants (hard red lines):
 *   - This module never opens, reads, stores, logs, or forwards credential
 *     files, tokens, API keys, cookies, environment secrets, or raw login
 *     state. There is no file-system access at all.
 *   - Probing happens exclusively through explicitly injected helpers
 *     (`resolveBinary` / `execCommand`, with `execStatus` accepted as an
 *     alias). The built-in fallback only invokes the official CLI's own
 *     `--version` and read-only login-status subcommands, with a minimal
 *     non-secret child environment and no shell.
 *   - Subprocess `stdout` / `stderr` are consumed only inside this module:
 *     the version is reduced to a semver string and the login check is
 *     reduced to `true` / `false` / `null`. Raw text never reaches a return
 *     value, an error message, or a log.
 *
 * The runtime import is deliberately type-only so this module cannot create a
 * circular initialization with the agents-bridge barrel.
 */
import { execFile } from "node:child_process";
import type { ExternalProviderName } from "./index.js";

/** Providers whose local installation / login state may be probed safely. */
export const PROBEABLE_EXTERNAL_PROVIDERS = ["claude", "codex", "antigravity"] as const;

/** Badge shown next to every external provider in the model catalog. */
export const EXTERNAL_SUBSCRIPTION_BADGE_ZH = "用你自己的订阅" as const;

export type ProviderAvailabilityStatus = "ready" | "not_installed" | "not_logged_in" | "unknown";

/**
 * Sanitized probe result. Intentionally contains no raw command output and no
 * field that could carry a credential, token, or secret.
 */
export interface ExternalProviderAvailability {
  readonly provider: ExternalProviderName;
  readonly displayName: string;
  readonly binaryName: string;
  readonly installed: boolean;
  readonly loggedIn: boolean | null;
  readonly status: ProviderAvailabilityStatus;
  readonly version: string | null;
  readonly subscriptionBadgeZh: string;
  readonly loginGuidanceZh: string | null;
  readonly installGuidanceZh: string | null;
  readonly checkedAt: number;
}

/**
 * Explicit, per-provider capability flags for the engine menu's gating logic.
 * Each flag reflects what this module's own adapters actually implement
 * (see `src/gateway/agents-bridge/{claude,codex,antigravity}.ts`), never a
 * guess: a `false` here means the adapter has no code path for that feature
 * today.
 */
export interface ExternalProviderCapabilities {
  readonly supportsEffort: boolean;
  readonly supportsInterject: boolean;
  readonly supportsModelSelection: boolean;
  readonly supportsApproval: boolean;
}

/** Sanitized catalog entry consumed by `pinkie_models` and Metre sub-sessions. */
export interface ExternalProviderCatalogItem {
  readonly id: string;
  readonly provider: ExternalProviderName;
  readonly displayName: string;
  readonly available: boolean;
  readonly status: ProviderAvailabilityStatus;
  readonly subscriptionBadgeZh: string;
  readonly guidanceZh: string | null;
  readonly models: readonly string[];
  readonly capabilities: ExternalProviderCapabilities;
}

export interface ProviderExecResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

/** Explicit dependency injection surface; all probing goes through these. */
export interface ProviderProbeDeps {
  resolveBinary?: (binaryName: string) => Promise<string | null>;
  execCommand?: (
    binaryPath: string,
    args: readonly string[],
    options: { timeoutMs: number },
  ) => Promise<ProviderExecResult>;
  /** Optional alias of `execCommand` for callers that name the status check. */
  execStatus?: (
    binaryPath: string,
    args: readonly string[],
    options: { timeoutMs: number },
  ) => Promise<ProviderExecResult>;
  now?: () => number;
  timeoutMs?: number;
}

type Executor = NonNullable<ProviderProbeDeps["execCommand"]>;

interface ProviderProbeSpec {
  readonly provider: ExternalProviderName;
  readonly displayName: string;
  readonly binaryName: string;
  readonly versionArgs: readonly string[];
  readonly loginArgs: readonly string[];
}

const PROVIDER_SPECS: Record<ExternalProviderName, ProviderProbeSpec> = {
  claude: {
    provider: "claude",
    displayName: "Claude Code",
    binaryName: "claude",
    versionArgs: ["--version"],
    loginArgs: ["auth", "status"],
  },
  codex: {
    provider: "codex",
    displayName: "Codex",
    binaryName: "codex",
    versionArgs: ["--version"],
    loginArgs: ["login", "status"],
  },
  antigravity: {
    provider: "antigravity",
    displayName: "Antigravity",
    binaryName: "antigravity",
    versionArgs: ["--version"],
    loginArgs: ["auth", "status"],
  },
};

/**
 * Officially-supported model ids per engine, sourced from each adapter's own
 * invocation surface (see `setModel`/`SAFE_MODEL` in `claude.ts` and the
 * `model` passthrough in `codex.ts`) -- never fabricated. Antigravity's ACP
 * `ensureThread`/`startTurn` signatures carry no `model` field at all (see
 * `antigravity.ts`), so it has no selectable models.
 */
export const PROVIDER_MODELS: Record<ExternalProviderName, readonly string[]> = {
  claude: ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"],
  codex: ["gpt-5.1-codex", "gpt-5.1-codex-mini", "gpt-5.1-codex-max"],
  antigravity: [],
};

/**
 * Explicit per-engine capability flags (see `ExternalProviderCapabilities`
 * doc comment). `supportsEffort` is false for all three: none of the local
 * adapters forward an effort/thinking parameter to the underlying engine
 * today. `supportsApproval` is true for all three: each has a real
 * approval request/response path in its own adapter.
 */
export const PROVIDER_CAPABILITIES: Record<ExternalProviderName, ExternalProviderCapabilities> = {
  claude: {
    supportsEffort: false,
    supportsInterject: true,
    supportsModelSelection: true,
    supportsApproval: true,
  },
  codex: {
    supportsEffort: false,
    supportsInterject: true,
    supportsModelSelection: true,
    supportsApproval: true,
  },
  antigravity: {
    supportsEffort: false,
    supportsInterject: false,
    supportsModelSelection: false,
    supportsApproval: true,
  },
};

const DEFAULT_TIMEOUT_MS = 2_000;
const TIMEOUT_EXIT_CODE = 124;
const MAX_OUTPUT_CHARS = 64 * 1024;

const UNKNOWN_STATUS_HINT_ZH =
  "暂时无法确认官方客户端的登录状态，请稍后重试；如需登录，请在对应客户端里完成官方登录。";

/** Matched only to reduce output to a version; never returned verbatim. */
const VERSION_PATTERN = /\bv?(\d+\.\d+\.\d+(?:[-+][0-9A-Za-z][0-9A-Za-z.-]{0,20})?)\b/;

/** Restricted, non-secret markers used solely for tri-state classification. */
const LOGGED_OUT_MARKERS = [
  "not logged in",
  "not signed in",
  "not currently logged in",
  "not currently signed in",
  "not yet logged in",
  "not yet signed in",
  "no login",
  "logged out",
  "signed out",
  "login required",
  "sign in required",
  "please log in",
  "please sign in",
  "authentication required",
  "unauthorized",
  "未登录",
  "请先登录",
  "需要登录",
  "登录已过期",
] as const;

const LOGGED_IN_MARKERS = ["logged in", "signed in", "已登录"] as const;

const JSON_LOGIN_FALSE_PATTERN = /"(?:logged_?in|authenticated|signed_?in)"\s*:\s*false\b/i;
const JSON_LOGIN_TRUE_PATTERN = /"(?:logged_?in|authenticated|signed_?in)"\s*:\s*true\b/i;
const JSON_LOGIN_KEY_PATTERN = /"(?:logged_?in|authenticated|signed_?in)"/i;
const UNSUPPORTED_SUBCOMMAND_PATTERNS = [
  "unknown command",
  "unknown subcommand",
  "unrecognized option",
  "unknown option",
  "invalid command",
] as const;

function assertProvider(value: unknown): asserts value is ExternalProviderName {
  if (
    typeof value !== "string" ||
    !(PROBEABLE_EXTERNAL_PROVIDERS as readonly string[]).includes(value)
  ) {
    throw new RangeError("Unsupported external provider");
  }
}

function normalizeTimeout(value: number | undefined): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.min(Math.floor(value), 60_000)
    : DEFAULT_TIMEOUT_MS;
}

/** Only non-secret routing / locale variables are forwarded to the child. */
export function safeChildEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const childEnv: NodeJS.ProcessEnv = {
    PATH: env.PATH ?? "",
    HOME: env.HOME ?? "",
    LANG: env.LANG ?? "C.UTF-8",
    USERPROFILE: env.USERPROFILE ?? "",
  };
  const OS_ROUTING_ENV_KEYS = [
    "SystemRoot",
    "WINDIR",
    "PATHEXT",
    "ComSpec",
    "APPDATA",
    "LOCALAPPDATA",
    "XDG_CONFIG_HOME",
    "XDG_STATE_HOME",
  ] as const;
  for (const key of OS_ROUTING_ENV_KEYS) {
    const value = env[key];
    if (typeof value === "string" && value.length > 0) {
      childEnv[key] = value;
    }
  }
  return childEnv;
}

/**
 * Selects a platform-appropriate executable path from a binary locator's
 * output without ever interpreting the payload as a shell command.
 */
export function selectResolvedBinaryPath(
  stdout: string,
  platform: NodeJS.Platform = process.platform,
): string | null {
  const lines = (typeof stdout === "string" ? stdout : "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  const firstLine = lines[0] ?? "";
  if (firstLine.length === 0 || firstLine.includes("\u0000")) {
    return null;
  }
  if (platform !== "win32") {
    return firstLine;
  }
  const safeLines = lines.filter((line) => !line.includes("\u0000"));
  for (const extension of [".exe", ".cmd", ".bat", ".com"] as const) {
    const match = safeLines.find((line) => line.toLowerCase().endsWith(extension));
    if (match !== undefined) {
      return match;
    }
  }
  return firstLine;
}

/**
 * Builds a `shell: false` exec spec. On Windows, `.cmd`/`.bat` shims must be
 * dispatched through ComSpec with quoting-disabled flags; arguments are still
 * passed as an array so the caller's strings are not reparsed by a shell.
 */
export function buildOfficialExecSpec(
  binaryPath: string,
  args: readonly string[],
  platform: NodeJS.Platform = process.platform,
  comSpec: string | undefined = process.env.ComSpec,
): { command: string; args: readonly string[] } {
  if (platform === "win32" && /\.(?:cmd|bat)$/i.test(binaryPath)) {
    return {
      command: comSpec?.trim() || "cmd.exe",
      args: ["/d", "/c", binaryPath, ...args],
    };
  }
  return { command: binaryPath, args };
}

/**
 * Normalizes an `execFile` callback error into a sanitized numeric exit code.
 * A killed / signaled child maps to the conventional timeout code, and any
 * error without a finite numeric code degrades to a spawn-style failure.
 */
export function normalizeExecFileExitCode(
  error: { killed?: boolean; signal?: unknown; code?: unknown } | null | undefined,
): number {
  if (!error) {
    return 0;
  }
  if (error.killed === true || Boolean(error.signal)) {
    return TIMEOUT_EXIT_CODE;
  }
  if (typeof error.code === "number" && Number.isFinite(error.code)) {
    return error.code;
  }
  return -1;
}

function runOfficialCommand(
  binaryPath: string,
  args: readonly string[],
  timeoutMs: number,
): Promise<ProviderExecResult> {
  return new Promise((resolve) => {
    try {
      const spec = buildOfficialExecSpec(binaryPath, args);
      execFile(
        spec.command,
        [...spec.args],
        {
          timeout: timeoutMs,
          maxBuffer: MAX_OUTPUT_CHARS,
          windowsHide: true,
          shell: false,
          env: safeChildEnv(),
        },
        (error, stdout, stderr) => {
          const exitCode = normalizeExecFileExitCode(error);
          resolve({
            exitCode,
            stdout: typeof stdout === "string" ? stdout : "",
            stderr: typeof stderr === "string" ? stderr : "",
          });
        },
      );
    } catch {
      resolve({ exitCode: -1, stdout: "", stderr: "" });
    }
  });
}

const defaultExecCommand: Executor = async (binaryPath, args, options) =>
  await runOfficialCommand(binaryPath, args, normalizeTimeout(options.timeoutMs));

/** Resolves only via the platform binary locator; no config file is opened. */
async function defaultResolveBinary(binaryName: string, timeoutMs: number): Promise<string | null> {
  const locator = process.platform === "win32" ? "where.exe" : "which";
  const result = await runOfficialCommand(locator, [binaryName], timeoutMs);
  if (result.exitCode !== 0) {
    return null;
  }
  return selectResolvedBinaryPath(result.stdout);
}

function getExecutor(deps: ProviderProbeDeps): Executor {
  if (deps.execCommand) {
    return deps.execCommand;
  }
  if (deps.execStatus) {
    return deps.execStatus;
  }
  return defaultExecCommand;
}

async function resolveBinaryPath(
  spec: ProviderProbeSpec,
  deps: ProviderProbeDeps,
  executor: Executor,
  timeoutMs: number,
): Promise<string | null> {
  if (deps.resolveBinary) {
    return await deps.resolveBinary(spec.binaryName);
  }
  // An injected executor resolves a bare command name through its own PATH.
  if (deps.execCommand || deps.execStatus) {
    return spec.binaryName;
  }
  return await defaultResolveBinary(spec.binaryName, timeoutMs);
}

/** A throwing binary locator is equivalent to a missing binary. */
async function resolveBinaryPathSafely(
  spec: ProviderProbeSpec,
  deps: ProviderProbeDeps,
  executor: Executor,
  timeoutMs: number,
): Promise<string | null> {
  try {
    return await resolveBinaryPath(spec, deps, executor, timeoutMs);
  } catch {
    return null;
  }
}

function assertNoUnhandledProvider(_provider: never): never {
  throw new RangeError("Unsupported external provider");
}

export function getProviderLoginGuidanceZh(provider: ExternalProviderName): string {
  assertProvider(provider);
  switch (provider) {
    case "claude":
      return "请在终端运行 claude 并完成官方登录（或在 Claude Code 客户端里登录）；本系统不会读取或保存你的账号密码、令牌或登录态。";
    case "codex":
      return "请在终端运行 codex login 并完成官方登录（或在 Codex 客户端里登录）；本系统不会读取或保存你的账号密码、令牌或登录态。";
    case "antigravity":
      return "请在 Antigravity 客户端里完成官方登录，或在终端运行其官方登录命令；本系统不会读取或保存你的账号密码、令牌或登录态。";
    default:
      return assertNoUnhandledProvider(provider);
  }
}

export function getProviderInstallGuidanceZh(provider: ExternalProviderName): string {
  assertProvider(provider);
  switch (provider) {
    case "claude":
      return "请先按官方文档安装 Claude Code 命令行工具，确认 claude 命令可用后重新打开终端再试。";
    case "codex":
      return "请先按官方文档安装 Codex 命令行工具，确认 codex 命令可用后重新打开终端再试。";
    case "antigravity":
      return "请先安装 Antigravity 官方客户端或命令行工具，确认 antigravity 命令可用后重新打开终端再试。";
    default:
      return assertNoUnhandledProvider(provider);
  }
}

/**
 * Extracts only a semantic version. Every other character of the input is
 * discarded, so no command output can be smuggled into the result.
 */
export function parseVersionSummary(output: string): string | null {
  if (typeof output !== "string") {
    return null;
  }
  const match = VERSION_PATTERN.exec(output);
  return match?.[1] ?? null;
}

/**
 * Tri-state login classification. The output text is scanned in memory only;
 * the function returns a boolean or null and never echoes the text.
 */
export function classifyLoginCheckResult(result: {
  exitCode: number;
  stdout: string;
  stderr: string;
}): boolean | null {
  if (!result || typeof result.exitCode !== "number") {
    return null;
  }
  const text = `${result.stdout ?? ""}\n${result.stderr ?? ""}`.toLowerCase();
  if (LOGGED_OUT_MARKERS.some((marker) => text.includes(marker))) {
    return false;
  }
  if (JSON_LOGIN_FALSE_PATTERN.test(text)) {
    return false;
  }
  // Keep explicit sign-outs, but partial output from a failed or interrupted
  // runner cannot establish readiness. Other provider exit codes vary.
  if (
    !Number.isInteger(result.exitCode) ||
    result.exitCode < 0 ||
    result.exitCode === TIMEOUT_EXIT_CODE
  ) {
    return null;
  }
  if (JSON_LOGIN_TRUE_PATTERN.test(text)) {
    return true;
  }
  if (LOGGED_IN_MARKERS.some((marker) => text.includes(marker))) {
    return true;
  }
  // A JSON login key whose value was neither `true` nor `false` (e.g.
  // truncated `{"loggedIn": tru`, `{"authenticated":`, or `{"loggedIn": null}`)
  // is not a login assertion; never let exitCode 0 turn it into `ready`.
  if (JSON_LOGIN_KEY_PATTERN.test(text)) {
    return null;
  }
  if (result.exitCode === 0) {
    return true;
  }
  if (
    result.exitCode !== 0 &&
    UNSUPPORTED_SUBCOMMAND_PATTERNS.some((marker) => text.includes(marker))
  ) {
    return null;
  }
  if (result.exitCode === 1) {
    return false;
  }
  return null;
}

function makeReport(
  spec: ProviderProbeSpec,
  status: ProviderAvailabilityStatus,
  details: {
    installed: boolean;
    loggedIn: boolean | null;
    version: string | null;
    checkedAt: number;
  },
): ExternalProviderAvailability {
  return {
    provider: spec.provider,
    displayName: spec.displayName,
    binaryName: spec.binaryName,
    installed: details.installed,
    loggedIn: details.loggedIn,
    status,
    version: details.version,
    subscriptionBadgeZh: EXTERNAL_SUBSCRIPTION_BADGE_ZH,
    loginGuidanceZh:
      status === "not_logged_in"
        ? getProviderLoginGuidanceZh(spec.provider)
        : status === "unknown"
          ? UNKNOWN_STATUS_HINT_ZH
          : null,
    installGuidanceZh:
      status === "not_installed" ? getProviderInstallGuidanceZh(spec.provider) : null,
    checkedAt: details.checkedAt,
  };
}

export async function probeExternalProviderAvailability(
  provider: ExternalProviderName,
  deps: ProviderProbeDeps = {},
): Promise<ExternalProviderAvailability> {
  assertProvider(provider);
  const spec = PROVIDER_SPECS[provider];
  const timeoutMs = normalizeTimeout(deps.timeoutMs);
  let checkedAt: number;
  try {
    checkedAt = deps.now?.() ?? Date.now();
  } catch {
    checkedAt = Date.now();
  }
  if (!Number.isFinite(checkedAt)) {
    checkedAt = Date.now();
  }

  const executor = getExecutor(deps);
  const binaryPath = await resolveBinaryPathSafely(spec, deps, executor, timeoutMs);
  if (typeof binaryPath !== "string" || binaryPath.length === 0) {
    return makeReport(spec, "not_installed", {
      installed: false,
      loggedIn: false,
      version: null,
      checkedAt,
    });
  }

  let version: string | null = null;
  try {
    const versionResult = await executor(binaryPath, spec.versionArgs, { timeoutMs });
    version = parseVersionSummary(`${versionResult?.stdout ?? ""}\n${versionResult?.stderr ?? ""}`);
  } catch {
    // A failed version check is non-fatal: only the login state decides status.
  }

  let loggedIn: boolean | null = null;
  try {
    const loginResult = await executor(binaryPath, spec.loginArgs, { timeoutMs });
    loggedIn = classifyLoginCheckResult({
      exitCode: loginResult?.exitCode ?? -1,
      stdout: loginResult?.stdout ?? "",
      stderr: loginResult?.stderr ?? "",
    });
  } catch {
    // A failed login check degrades to the unknown status below.
  }

  const status: ProviderAvailabilityStatus =
    loggedIn === true ? "ready" : loggedIn === false ? "not_logged_in" : "unknown";
  return makeReport(spec, status, {
    installed: true,
    loggedIn,
    version,
    checkedAt,
  });
}

export async function probeAllExternalProviders(
  deps: ProviderProbeDeps = {},
): Promise<readonly ExternalProviderAvailability[]> {
  const reports: ExternalProviderAvailability[] = [];
  for (const provider of PROBEABLE_EXTERNAL_PROVIDERS) {
    try {
      reports.push(await probeExternalProviderAvailability(provider, deps));
    } catch {
      // One provider's failure must never prevent the other two from probing.
      let checkedAt: number;
      try {
        checkedAt = deps.now?.() ?? Date.now();
      } catch {
        checkedAt = Date.now();
      }
      reports.push(
        makeReport(PROVIDER_SPECS[provider], "unknown", {
          installed: false,
          loggedIn: null,
          version: null,
          checkedAt: Number.isFinite(checkedAt) ? checkedAt : Date.now(),
        }),
      );
    }
  }
  return reports;
}

export function toExternalProviderCatalogItem(
  report: ExternalProviderAvailability,
): ExternalProviderCatalogItem {
  return {
    id: `external:${report.provider}`,
    provider: report.provider,
    displayName: report.displayName,
    available: report.status === "ready",
    status: report.status,
    subscriptionBadgeZh: EXTERNAL_SUBSCRIPTION_BADGE_ZH,
    guidanceZh: report.loginGuidanceZh ?? report.installGuidanceZh,
    models: PROVIDER_MODELS[report.provider],
    capabilities: PROVIDER_CAPABILITIES[report.provider],
  };
}
