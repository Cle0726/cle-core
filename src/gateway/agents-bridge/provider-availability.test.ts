/**
 * Tests for K8-2 §2/§3 availability probing and Chinese login guidance.
 *
 * No real CLI, credential file, or network endpoint is touched: every probe is
 * driven by injected fakes, including deliberately secret-looking output to
 * prove that nothing leaks through the sanitized result objects.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import {
  buildOfficialExecSpec,
  classifyLoginCheckResult,
  EXTERNAL_SUBSCRIPTION_BADGE_ZH,
  getProviderInstallGuidanceZh,
  getProviderLoginGuidanceZh,
  normalizeExecFileExitCode,
  parseVersionSummary,
  probeAllExternalProviders,
  probeExternalProviderAvailability,
  PROBEABLE_EXTERNAL_PROVIDERS,
  PROVIDER_CAPABILITIES,
  PROVIDER_MODELS,
  safeChildEnv,
  selectResolvedBinaryPath,
  toExternalProviderCatalogItem,
  type ExternalProviderAvailability,
  type ProviderExecResult,
  type ProviderProbeDeps,
} from "./provider-availability.js";

const FAKE_NOW = 1_700_000_000_000;

const SECRET_SAMPLES = [
  "Bearer sk-ant-abcdefghijklmnopqrstuvwxyz123456",
  "sk-ant-api03-VERYSECRETKEYMATERIAL1234567890",
  "password=hunter2-topsecret",
  "Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.secretpayload.signature",
] as const;

type Executor = NonNullable<ProviderProbeDeps["execCommand"]>;

interface FakeOptions {
  readonly resolve?: (binaryName: string) => Promise<string | null>;
  readonly run?: (args: readonly string[]) => ProviderExecResult;
  readonly now?: () => number;
  readonly timeoutMs?: number;
  readonly useStatusAlias?: boolean;
  readonly executor?: Executor;
}

function fakeDeps(options: FakeOptions = {}): ProviderProbeDeps {
  const executor: Executor =
    options.executor ??
    (async (_binaryPath, args) => options.run?.(args) ?? { exitCode: 0, stdout: "", stderr: "" });
  const base: ProviderProbeDeps = {
    resolveBinary:
      options.resolve ?? (async (binaryName: string) => `/usr/local/bin/${binaryName}`),
    now: options.now ?? (() => FAKE_NOW),
    timeoutMs: options.timeoutMs,
  };
  if (options.useStatusAlias) {
    base.execStatus = executor;
  } else {
    base.execCommand = executor;
  }
  return base;
}

function readyRun(args: readonly string[]): ProviderExecResult {
  return args[0] === "--version"
    ? { exitCode: 0, stdout: "tool 2.1.45", stderr: "" }
    : { exitCode: 0, stdout: "logged in as local user", stderr: "" };
}

function leakingRun(args: readonly string[]): ProviderExecResult {
  const secrets = SECRET_SAMPLES.join("\n");
  return args[0] === "--version"
    ? { exitCode: 0, stdout: `tool 2.1.45\n${secrets}`, stderr: secrets }
    : { exitCode: 0, stdout: `logged in\n${secrets}`, stderr: secrets };
}

function assertNoSecrets(value: string): void {
  for (const secret of SECRET_SAMPLES) {
    expect(value).not.toContain(secret);
  }
  for (const fragment of ["Bearer", "sk-ant-", "password=", "eyJhbGciOi", "hunter2"]) {
    expect(value).not.toContain(fragment);
  }
}

describe("constants and provider inventory", () => {
  it("exposes the three probeable providers in a stable order", () => {
    expect(PROBEABLE_EXTERNAL_PROVIDERS).toEqual(["claude", "codex", "antigravity"]);
  });

  it("exposes the fixed Chinese subscription badge", () => {
    expect(EXTERNAL_SUBSCRIPTION_BADGE_ZH).toBe("用你自己的订阅");
  });

  it("does not import the provider barrel at runtime (type-only import)", () => {
    const source = readFileSync(new URL("./provider-availability.ts", import.meta.url), "utf8");
    expect(source).toContain('import type { ExternalProviderName } from "./index.js"');
    expect(source).not.toMatch(/import\s+\{[^}]*ExternalProviderName\s*\}\s+from/);
  });
});

describe("Chinese guidance helpers", () => {
  it.each(["claude", "codex", "antigravity"] as const)(
    "gives login guidance for %s that disclaims credential handling",
    (provider) => {
      const guidance = getProviderLoginGuidanceZh(provider);
      expect(guidance).toContain("登录");
      expect(guidance).toContain("不会读取或保存");
      expect(guidance).toContain("本系统");
    },
  );

  it("mentions the official claude command for Claude Code", () => {
    expect(getProviderLoginGuidanceZh("claude")).toContain("claude");
  });

  it("mentions the official codex login command for Codex", () => {
    expect(getProviderLoginGuidanceZh("codex")).toContain("codex login");
  });

  it.each(["claude", "codex", "antigravity"] as const)(
    "gives install guidance for %s mentioning official installation",
    (provider) => {
      const guidance = getProviderInstallGuidanceZh(provider);
      expect(guidance).toContain("安装");
      expect(guidance).toContain("官方");
      expect(guidance).toContain(provider);
    },
  );

  it("rejects an unsupported provider in login guidance", () => {
    expect(() => getProviderLoginGuidanceZh("bogus" as "claude")).toThrow(RangeError);
  });

  it("rejects an unsupported provider in install guidance", () => {
    expect(() => getProviderInstallGuidanceZh("" as "claude")).toThrow(RangeError);
  });
});

describe("normalizeExecFileExitCode", () => {
  it("treats a missing callback error as a clean exit", () => {
    expect(normalizeExecFileExitCode(null)).toBe(0);
    expect(normalizeExecFileExitCode(undefined)).toBe(0);
  });

  it("maps killed or signaled children to the timeout code", () => {
    expect(normalizeExecFileExitCode({ killed: true, signal: "SIGTERM" })).toBe(124);
    expect(normalizeExecFileExitCode({ signal: "SIGKILL" })).toBe(124);
  });

  it("lets killed/timeout take precedence over a numeric exit code", () => {
    expect(normalizeExecFileExitCode({ killed: true, code: 1 })).toBe(124);
  });

  it.each([
    [{ code: 0 }, 0],
    [{ code: 1 }, 1],
    [{ code: 2 }, 2],
  ] as const)("preserves a finite numeric exit code for %o", (error, expected) => {
    expect(normalizeExecFileExitCode(error)).toBe(expected);
  });

  it.each([{ code: "ENOENT" }, { code: "EACCES" }, {}, { code: Number.NaN }])(
    "degrades an unusable error to -1 for %o",
    (error) => {
      expect(normalizeExecFileExitCode(error)).toBe(-1);
    },
  );
});

describe("parseVersionSummary", () => {
  it("extracts a semantic version and strips surrounding text", () => {
    expect(parseVersionSummary("claude code 2.1.45 (official build)")).toBe("2.1.45");
  });

  it("accepts a leading v and prerelease suffix", () => {
    expect(parseVersionSummary("codex v2.0.1-beta.4 ready")).toBe("2.0.1-beta.4");
  });

  it("strips secret-looking text around the version", () => {
    const parsed = parseVersionSummary(`${SECRET_SAMPLES[0]}\nclaude 2.1.45\n${SECRET_SAMPLES[1]}`);
    expect(parsed).toBe("2.1.45");
    assertNoSecrets(parsed ?? "");
  });

  it("returns null when there is no semantic version", () => {
    expect(parseVersionSummary("logged in")).toBeNull();
  });

  it("returns null for an empty string", () => {
    expect(parseVersionSummary("")).toBeNull();
  });

  it("returns null for a non-String input", () => {
    expect(parseVersionSummary(undefined as unknown as string)).toBeNull();
  });
});

describe("classifyLoginCheckResult", () => {
  it("treats a clean zero exit as logged in", () => {
    expect(classifyLoginCheckResult({ exitCode: 0, stdout: "", stderr: "" })).toBe(true);
  });

  it("respects an explicit positive login marker", () => {
    expect(classifyLoginCheckResult({ exitCode: 0, stdout: "Logged in locally", stderr: "" })).toBe(
      true,
    );
  });

  it("treats a non-zero exit with a logout marker as logged out", () => {
    expect(classifyLoginCheckResult({ exitCode: 1, stdout: "not logged in", stderr: "" })).toBe(
      false,
    );
  });

  it("treats a plain non-zero exit as logged out", () => {
    expect(classifyLoginCheckResult({ exitCode: 1, stdout: "", stderr: "error" })).toBe(false);
  });

  it("returns null for an ambiguous timeout exit code", () => {
    expect(classifyLoginCheckResult({ exitCode: 124, stdout: "", stderr: "" })).toBeNull();
  });

  it("returns null for a malformed result", () => {
    expect(
      classifyLoginCheckResult(
        undefined as unknown as {
          exitCode: number;
          stdout: string;
          stderr: string;
        },
      ),
    ).toBeNull();
  });

  it("recognizes Chinese login markers without echoing output", () => {
    expect(classifyLoginCheckResult({ exitCode: 0, stdout: "已登录", stderr: "" })).toBe(true);
    expect(classifyLoginCheckResult({ exitCode: 1, stdout: "未登录", stderr: "" })).toBe(false);
  });

  it("prefers logout markers over a positive exit code", () => {
    expect(classifyLoginCheckResult({ exitCode: 0, stdout: "please sign in", stderr: "" })).toBe(
      false,
    );
  });

  it("never includes output text in its boolean/null result", () => {
    const result = classifyLoginCheckResult({
      exitCode: 0,
      stdout: SECRET_SAMPLES.join("\n"),
      stderr: SECRET_SAMPLES[2],
    });
    assertNoSecrets(JSON.stringify(result));
    expect(result).toBe(true);
  });

  it("honors JSON login status booleans ahead of a zero exit code", () => {
    expect(
      classifyLoginCheckResult({ exitCode: 0, stdout: '{"loggedIn": false}', stderr: "" }),
    ).toBe(false);
    expect(
      classifyLoginCheckResult({ exitCode: 0, stdout: '{"authenticated": false}', stderr: "" }),
    ).toBe(false);
    expect(
      classifyLoginCheckResult({ exitCode: 0, stdout: '{"signed_in": false}', stderr: "" }),
    ).toBe(false);
    expect(
      classifyLoginCheckResult({ exitCode: 0, stdout: '{"loggedIn": true}', stderr: "" }),
    ).toBe(true);
  });

  it("reports an unsupported status subcommand or flag as unknown", () => {
    expect(
      classifyLoginCheckResult({
        exitCode: 1,
        stdout: 'unknown command "auth"',
        stderr: "",
      }),
    ).toBeNull();
    expect(
      classifyLoginCheckResult({ exitCode: 1, stdout: "", stderr: "unrecognized option --status" }),
    ).toBeNull();
  });

  it("returns null for a spawn failure exit code", () => {
    expect(classifyLoginCheckResult({ exitCode: -1, stdout: "", stderr: "" })).toBeNull();
  });

  it.each([124, -1, Number.NaN, 1.5])(
    "cannot confirm a positive JSON status without a completed check (exit %s)",
    (exitCode) => {
      expect(
        classifyLoginCheckResult({ exitCode, stdout: '{"loggedIn": true}', stderr: "" }),
      ).toBeNull();
    },
  );

  it("keeps explicit sign-outs even when the check was interrupted", () => {
    expect(classifyLoginCheckResult({ exitCode: 124, stdout: "", stderr: "not logged in" })).toBe(
      false,
    );
    expect(
      classifyLoginCheckResult({ exitCode: -1, stdout: '{"loggedIn": false}', stderr: "" }),
    ).toBe(false);
  });

  it("still honors an explicit status on a completed provider-specific exit", () => {
    expect(classifyLoginCheckResult({ exitCode: 2, stdout: "Logged in locally", stderr: "" })).toBe(
      true,
    );
  });
});

describe("selectResolvedBinaryPath", () => {
  it("returns the first trimmed line on darwin and linux", () => {
    for (const platform of ["darwin", "linux"] as const) {
      expect(selectResolvedBinaryPath("/usr/local/bin/claude\nignored", platform)).toBe(
        "/usr/local/bin/claude",
      );
    }
  });

  it("prefers a .cmd shim over an extensionless Unix shim on win32", () => {
    expect(selectResolvedBinaryPath("/usr/local/bin/claude\nC:\\bin\\claude.cmd", "win32")).toBe(
      "C:\\bin\\claude.cmd",
    );
  });

  it("prefers .exe over .cmd, .bat and .com on win32", () => {
    expect(
      selectResolvedBinaryPath(
        "C:\\bin\\claude.bat\nC:\\bin\\claude.cmd\nC:\\bin\\claude.exe\nC:\\bin\\claude.com",
        "win32",
      ),
    ).toBe("C:\\bin\\claude.exe");
  });

  it("rejects NUL-containing paths", () => {
    expect(selectResolvedBinaryPath("/usr/local/bin/claude\u0000injected", "linux")).toBeNull();
    expect(selectResolvedBinaryPath("C:\\bin\\claude\u0000injected", "win32")).toBeNull();
  });
});

describe("buildOfficialExecSpec", () => {
  it("wraps .cmd and .bat shims through ComSpec on win32", () => {
    expect(
      buildOfficialExecSpec(
        "C:\\bin\\claude.cmd",
        ["auth", "status"],
        "win32",
        "C:\\Windows\\System32\\cmd.exe",
      ),
    ).toEqual({
      command: "C:\\Windows\\System32\\cmd.exe",
      args: ["/d", "/c", "C:\\bin\\claude.cmd", "auth", "status"],
    });
    expect(buildOfficialExecSpec("claude.bat", ["--version"], "win32", undefined)).toEqual({
      command: "cmd.exe",
      args: ["/d", "/c", "claude.bat", "--version"],
    });
  });

  it("leaves .exe and POSIX binaries untouched", () => {
    expect(buildOfficialExecSpec("C:\\bin\\claude.exe", ["--version"], "win32", "cmd.exe")).toEqual(
      {
        command: "C:\\bin\\claude.exe",
        args: ["--version"],
      },
    );
    expect(
      buildOfficialExecSpec("/usr/local/bin/claude", ["--version"], "linux", "cmd.exe"),
    ).toEqual({
      command: "/usr/local/bin/claude",
      args: ["--version"],
    });
  });
});

describe("safeChildEnv", () => {
  it("forwards only non-secret OS routing variables", () => {
    const childEnv = safeChildEnv({
      PATH: "/usr/bin",
      HOME: "/home/test",
      LANG: "en_US.UTF-8",
      USERPROFILE: "C:\\Users\\test",
      SystemRoot: "C:\\Windows",
      WINDIR: "C:\\Windows",
      PATHEXT: ".COM;.EXE;.BAT;.CMD",
      ComSpec: "C:\\Windows\\System32\\cmd.exe",
      APPDATA: "C:\\Users\\test\\AppData\\Roaming",
      LOCALAPPDATA: "C:\\Users\\test\\AppData\\Local",
      XDG_CONFIG_HOME: "/home/test/.config",
      XDG_STATE_HOME: "/home/test/.local/state",
      OPENAI_API_KEY: "secret-openai",
      ANTHROPIC_API_KEY: "secret-anthropic",
      GITHUB_TOKEN: "secret-github",
    });
    expect(childEnv).toEqual({
      PATH: "/usr/bin",
      HOME: "/home/test",
      LANG: "en_US.UTF-8",
      USERPROFILE: "C:\\Users\\test",
      SystemRoot: "C:\\Windows",
      WINDIR: "C:\\Windows",
      PATHEXT: ".COM;.EXE;.BAT;.CMD",
      ComSpec: "C:\\Windows\\System32\\cmd.exe",
      APPDATA: "C:\\Users\\test\\AppData\\Roaming",
      LOCALAPPDATA: "C:\\Users\\test\\AppData\\Local",
      XDG_CONFIG_HOME: "/home/test/.config",
      XDG_STATE_HOME: "/home/test/.local/state",
    });
  });

  it("omits empty routing variables and supplies locale defaults", () => {
    const childEnv = safeChildEnv({ SystemRoot: "", XDG_CONFIG_HOME: "/xdg/config" });
    expect(childEnv.PATH).toBe("");
    expect(childEnv.LANG).toBe("C.UTF-8");
    expect(childEnv.SystemRoot).toBeUndefined();
    expect(childEnv.XDG_CONFIG_HOME).toBe("/xdg/config");
  });
});

describe("probeExternalProviderAvailability status matrix", () => {
  const providers = ["claude", "codex", "antigravity"] as const;

  it.each([
    ["claude", "You are not currently logged in.", 1],
    ["codex", "You are not currently signed in.", 0],
    ["claude", "You are not yet logged in.", 0],
    ["antigravity", "You are not yet signed in.", 1],
  ] as const)("%s: %s must not enable the engine", async (provider, message, exitCode) => {
    const report = await probeExternalProviderAvailability(
      provider,
      fakeDeps({
        run: (args) =>
          args[0] === "--version"
            ? { exitCode: 0, stdout: "2.1.45", stderr: "" }
            : { exitCode, stdout: "", stderr: message },
      }),
    );
    expect(report).toMatchObject({ loggedIn: false, status: "not_logged_in" });
    expect(toExternalProviderCatalogItem(report)).toMatchObject({
      available: false,
      guidanceZh: getProviderLoginGuidanceZh(provider),
    });
  });

  for (const provider of providers) {
    it(`${provider}: ready when binary exists and login check succeeds`, async () => {
      const report = await probeExternalProviderAvailability(provider, fakeDeps({ run: readyRun }));
      expect(report).toMatchObject({
        provider,
        installed: true,
        loggedIn: true,
        status: "ready",
        version: "2.1.45",
        checkedAt: FAKE_NOW,
        loginGuidanceZh: null,
        installGuidanceZh: null,
        subscriptionBadgeZh: EXTERNAL_SUBSCRIPTION_BADGE_ZH,
      });
    });

    it(`${provider}: not_installed when binary is missing`, async () => {
      const report = await probeExternalProviderAvailability(
        provider,
        fakeDeps({ resolve: async () => null, run: readyRun }),
      );
      expect(report).toMatchObject({
        provider,
        installed: false,
        loggedIn: false,
        status: "not_installed",
        version: null,
        loginGuidanceZh: null,
      });
      expect(report.installGuidanceZh).toBeTruthy();
    });

    it(`${provider}: not_logged_in when the official check reports logged out`, async () => {
      const report = await probeExternalProviderAvailability(
        provider,
        fakeDeps({
          run: (args) =>
            args[0] === "--version"
              ? { exitCode: 0, stdout: "2.1.45", stderr: "" }
              : { exitCode: 1, stdout: "not logged in", stderr: "" },
        }),
      );
      expect(report).toMatchObject({
        provider,
        installed: true,
        loggedIn: false,
        status: "not_logged_in",
        installGuidanceZh: null,
      });
      expect(report.loginGuidanceZh).toContain("登录");
    });

    it(`${provider}: unknown when the status check is ambiguous`, async () => {
      const report = await probeExternalProviderAvailability(
        provider,
        fakeDeps({
          run: (args) =>
            args[0] === "--version"
              ? { exitCode: 0, stdout: "2.1.45", stderr: "" }
              : { exitCode: 124, stdout: "", stderr: "timed out" },
        }),
      );
      expect(report).toMatchObject({
        provider,
        installed: true,
        loggedIn: null,
        status: "unknown",
        version: "2.1.45",
        installGuidanceZh: null,
      });
      expect(report.loginGuidanceZh).toBeTruthy();
    });
  }
});

describe("probeExternalProviderAvailability error handling", () => {
  it.each([{ killed: true }, { signal: "SIGTERM" }, { code: "ENOENT" }])(
    "keeps the catalog unavailable when the status runner fails with %o",
    async (error) => {
      const report = await probeExternalProviderAvailability(
        "codex",
        fakeDeps({
          run: (args) =>
            args[0] === "--version"
              ? readyRun(args)
              : { ...readyRun(args), exitCode: normalizeExecFileExitCode(error) },
        }),
      );
      expect(report).toMatchObject({ installed: true, loggedIn: null, status: "unknown" });
      expect(toExternalProviderCatalogItem(report)).toMatchObject({
        available: false,
        status: "unknown",
      });
    },
  );

  it("treats a throwing resolveBinary as not_installed", async () => {
    const report = await probeExternalProviderAvailability(
      "claude",
      fakeDeps({
        resolve: async () => {
          throw new Error("locator failed");
        },
      }),
    );
    expect(report.status).toBe("not_installed");
    expect(report.installed).toBe(false);
    expect(report.loggedIn).toBe(false);
  });

  it("treats an empty resolved path as not_installed", async () => {
    const report = await probeExternalProviderAvailability(
      "claude",
      fakeDeps({ resolve: async () => "" }),
    );
    expect(report.status).toBe("not_installed");
  });

  it("keeps the report ready when the version command throws", async () => {
    const report = await probeExternalProviderAvailability(
      "codex",
      fakeDeps({
        run: (args) => {
          if (args[0] === "--version") {
            throw new Error("version failed");
          }
          return { exitCode: 0, stdout: "logged in", stderr: "" };
        },
      }),
    );
    expect(report.status).toBe("ready");
    expect(report.version).toBeNull();
  });

  it("degrades to unknown when the login command throws", async () => {
    const report = await probeExternalProviderAvailability(
      "antigravity",
      fakeDeps({
        run: (args) => {
          if (args[0] !== "--version") {
            throw new Error("status failed");
          }
          return { exitCode: 0, stdout: "3.2.1", stderr: "" };
        },
      }),
    );
    expect(report.status).toBe("unknown");
    expect(report.loggedIn).toBeNull();
    expect(report.installed).toBe(true);
  });

  it("passes the configured timeout to every command", async () => {
    const seen: number[] = [];
    const executor: Executor = async (_binary, _args, options) => {
      seen.push(options.timeoutMs);
      return { exitCode: 0, stdout: "2.1.45 logged in", stderr: "" };
    };
    await probeExternalProviderAvailability("claude", {
      resolveBinary: async () => "/bin/claude",
      execCommand: executor,
      timeoutMs: 123,
    });
    expect(seen).toEqual([123, 123]);
  });

  it("uses a default timeout when none is configured", async () => {
    const seen: number[] = [];
    const executor: Executor = async (_binary, _args, options) => {
      seen.push(options.timeoutMs);
      return { exitCode: 0, stdout: "2.1.45 logged in", stderr: "" };
    };
    await probeExternalProviderAvailability("claude", {
      resolveBinary: async () => "/bin/claude",
      execCommand: executor,
    });
    expect(seen).toHaveLength(2);
    expect(seen[0]).toBeGreaterThan(0);
  });

  it("accepts execStatus as the status-command alias", async () => {
    const executor = vi.fn<Executor>(async () => ({
      exitCode: 0,
      stdout: "2.1.45 logged in",
      stderr: "",
    }));
    const report = await probeExternalProviderAvailability(
      "codex",
      fakeDeps({ useStatusAlias: true, executor }),
    );
    expect(report.status).toBe("ready");
    expect(executor).toHaveBeenCalledTimes(2);
  });

  it("falls back to the current time when now() fails", async () => {
    const report = await probeExternalProviderAvailability(
      "claude",
      fakeDeps({
        now: () => {
          throw new Error("clock failed");
        },
        run: readyRun,
      }),
    );
    expect(Number.isFinite(report.checkedAt)).toBe(true);
  });

  it.each(['{"loggedIn": tru', '{"authenticated":', '{"loggedIn": null}'])(
    "treats truncated JSON login output %j as unknown without throwing",
    async (stdout) => {
      const report = await probeExternalProviderAvailability(
        "claude",
        fakeDeps({
          run: (args) =>
            args[0] === "--version"
              ? { exitCode: 0, stdout: "2.1.45", stderr: "" }
              : { exitCode: 0, stdout, stderr: "" },
        }),
      );
      expect(report).toMatchObject({
        installed: true,
        loggedIn: null,
        status: "unknown",
        version: "2.1.45",
      });
      expect(report.loginGuidanceZh).toBeTruthy();
    },
  );

  it("rejects an invalid provider with RangeError", async () => {
    await expect(
      probeExternalProviderAvailability("unknown" as "claude", fakeDeps()),
    ).rejects.toThrow(RangeError);
  });
});

describe("probeAllExternalProviders", () => {
  it("probes all three providers in the documented order", async () => {
    const reports = await probeAllExternalProviders(fakeDeps({ run: readyRun }));
    expect(reports.map((report) => report.provider)).toEqual(["claude", "codex", "antigravity"]);
    expect(reports.every((report) => report.status === "ready")).toBe(true);
  });

  it("isolates a failing provider from the other two", async () => {
    const reports = await probeAllExternalProviders(
      fakeDeps({
        resolve: async (binaryName) => {
          if (binaryName === "codex") {
            throw new Error("resolver exploded");
          }
          return `/bin/${binaryName}`;
        },
        run: (args) => {
          if (args[0] === "--version") {
            return { exitCode: 0, stdout: "2.1.45", stderr: "" };
          }
          return { exitCode: 0, stdout: "logged in", stderr: "" };
        },
      }),
    );
    expect(reports).toHaveLength(3);
    expect(reports.map((report) => report.status)).toEqual(["ready", "not_installed", "ready"]);
  });

  it("keeps probing when one executor always throws", async () => {
    const reports = await probeAllExternalProviders(
      fakeDeps({
        run: (args) => {
          if (args[0] === "--version") {
            return { exitCode: 0, stdout: "2.1.45", stderr: "" };
          }
          throw new Error("status exploded");
        },
      }),
    );
    expect(reports).toHaveLength(3);
    expect(reports.every((report) => report.status === "unknown")).toBe(true);
  });

  it("uses the injected clock for every report", async () => {
    const reports = await probeAllExternalProviders(fakeDeps({ now: () => 42, run: readyRun }));
    expect(reports.map((report) => report.checkedAt)).toEqual([42, 42, 42]);
  });

  it("does not reject when the clock throws", async () => {
    const reports = await probeAllExternalProviders(
      fakeDeps({
        now: () => {
          throw new Error("clock exploded");
        },
        run: readyRun,
      }),
    );
    expect(reports).toHaveLength(3);
    expect(reports.every((report) => Number.isFinite(report.checkedAt))).toBe(true);
  });
});

describe("toExternalProviderCatalogItem", () => {
  const baseReport: ExternalProviderAvailability = {
    provider: "claude",
    displayName: "Claude Code",
    binaryName: "claude",
    installed: true,
    loggedIn: true,
    status: "ready",
    version: "2.1.45",
    subscriptionBadgeZh: EXTERNAL_SUBSCRIPTION_BADGE_ZH,
    loginGuidanceZh: null,
    installGuidanceZh: null,
    checkedAt: FAKE_NOW,
  };

  it("marks a ready report as available", () => {
    expect(toExternalProviderCatalogItem(baseReport)).toMatchObject({
      id: "external:claude",
      provider: "claude",
      available: true,
      status: "ready",
      guidanceZh: null,
    });
  });

  it.each(["not_installed", "not_logged_in", "unknown"] as const)(
    "marks a %s report as unavailable",
    (status) => {
      const item = toExternalProviderCatalogItem({ ...baseReport, status });
      expect(item.available).toBe(false);
      expect(item.status).toBe(status);
    },
  );

  it("always carries the Chinese subscription badge", () => {
    for (const status of ["ready", "not_installed", "not_logged_in", "unknown"] as const) {
      expect(toExternalProviderCatalogItem({ ...baseReport, status }).subscriptionBadgeZh).toBe(
        "用你自己的订阅",
      );
    }
  });

  it("propagates Chinese guidance into the catalog item", () => {
    const item = toExternalProviderCatalogItem({
      ...baseReport,
      status: "not_logged_in",
      loggedIn: false,
      loginGuidanceZh: "请先登录",
    });
    expect(item.guidanceZh).toBe("请先登录");
  });

  it("does not forward the version or raw fields into the catalog item", () => {
    const item = toExternalProviderCatalogItem(baseReport);
    expect(Object.keys(item)).not.toContain("version");
    expect(Object.keys(item)).not.toContain("stdout");
    expect(Object.keys(item)).not.toContain("stderr");
  });

  it.each(PROBEABLE_EXTERNAL_PROVIDERS)(
    "carries %s's real model list and capability flags regardless of status",
    (provider) => {
      const item = toExternalProviderCatalogItem({ ...baseReport, provider, status: "unknown" });
      expect(item.models).toEqual(PROVIDER_MODELS[provider]);
      expect(item.capabilities).toEqual(PROVIDER_CAPABILITIES[provider]);
    },
  );

  it("gives claude and codex a non-empty, selectable model list", () => {
    expect(PROVIDER_MODELS.claude.length).toBeGreaterThan(0);
    expect(PROVIDER_MODELS.codex.length).toBeGreaterThan(0);
    for (const model of [...PROVIDER_MODELS.claude, ...PROVIDER_MODELS.codex]) {
      expect(typeof model).toBe("string");
      expect(model.length).toBeGreaterThan(0);
    }
  });

  it("gives antigravity an empty model list because its ACP surface has no model field", () => {
    expect(PROVIDER_MODELS.antigravity).toEqual([]);
  });

  it("marks antigravity as not supporting interject or model selection", () => {
    expect(PROVIDER_CAPABILITIES.antigravity).toEqual({
      supportsEffort: false,
      supportsInterject: false,
      supportsModelSelection: false,
      supportsApproval: true,
    });
  });

  it("marks claude and codex as supporting interject and model selection", () => {
    for (const provider of ["claude", "codex"] as const) {
      expect(PROVIDER_CAPABILITIES[provider]).toEqual({
        supportsEffort: false,
        supportsInterject: true,
        supportsModelSelection: true,
        supportsApproval: true,
      });
    }
  });

  it("never claims effort/thinking support for any of the three engines", () => {
    for (const provider of PROBEABLE_EXTERNAL_PROVIDERS) {
      expect(PROVIDER_CAPABILITIES[provider].supportsEffort).toBe(false);
    }
  });
});

describe("security red lines", () => {
  it.each(["ready", "not_installed", "not_logged_in", "unknown"] as const)(
    "never leaks secret-looking command output for a %s probe",
    async (status) => {
      const report =
        status === "not_installed"
          ? await probeExternalProviderAvailability(
              "claude",
              fakeDeps({ resolve: async () => null, run: leakingRun }),
            )
          : await probeExternalProviderAvailability(
              "claude",
              fakeDeps({
                run: (args) => {
                  if (args[0] === "--version") {
                    return leakingRun(args);
                  }
                  if (status === "ready") {
                    return leakingRun(args);
                  }
                  if (status === "not_logged_in") {
                    return {
                      exitCode: 1,
                      stdout: `not logged in\n${SECRET_SAMPLES[0]}`,
                      stderr: SECRET_SAMPLES[2],
                    };
                  }
                  return { exitCode: 124, stdout: SECRET_SAMPLES[1], stderr: SECRET_SAMPLES[3] };
                },
              }),
            );
      expect(report.status).toBe(status);
      assertNoSecrets(JSON.stringify(report));
      assertNoSecrets(JSON.stringify(toExternalProviderCatalogItem(report)));
    },
  );

  it("exposes only whitelisted fields on the report object", async () => {
    const report = await probeExternalProviderAvailability("claude", fakeDeps({ run: leakingRun }));
    expect(Object.keys(report).toSorted()).toEqual(
      [
        "binaryName",
        "checkedAt",
        "displayName",
        "installGuidanceZh",
        "installed",
        "loggedIn",
        "loginGuidanceZh",
        "provider",
        "status",
        "subscriptionBadgeZh",
        "version",
      ].toSorted(),
    );
  });

  it("keeps batch reports free of secret-looking output", async () => {
    const reports = await probeAllExternalProviders(fakeDeps({ run: leakingRun }));
    assertNoSecrets(JSON.stringify(reports));
    assertNoSecrets(JSON.stringify(reports.map(toExternalProviderCatalogItem)));
  });

  it("module source imports no file-system APIs and reads no credential paths", () => {
    const source = readFileSync(new URL("./provider-availability.ts", import.meta.url), "utf8");
    expect(source).not.toContain(["node", ":", "fs"].join(""));
    expect(source).not.toContain("readFile");
    expect(source).not.toContain(".credentials");
    expect(source).not.toContain(".config/gcloud");
    expect(source).not.toContain("auth.json");
    expect(source).not.toContain("process.env.OPENAI_API_KEY");
    expect(source).toContain('from "node:child_process"');
  });

  it("module source contains no forbidden UI or branding tokens", () => {
    const source = readFileSync(new URL("./provider-availability.ts", import.meta.url), "utf8");
    expect(source).not.toContain(["window", ".", "_", "_"].join(""));
    expect(source).not.toContain(["globalThis", ".", "_", "_"].join(""));
    expect(source).not.toContain(["!", "important"].join(""));
    expect(source).not.toContain(["T", "3"].join(""));
    expect(source).not.toContain(["t", "3code"].join(""));
  });

  it("module source contains no raw NUL byte and the binary-locator guard rejects a NUL-containing path", () => {
    const source = readFileSync(new URL("./provider-availability.ts", import.meta.url), "utf8");
    expect(source.includes("\u0000")).toBe(false);
    expect(source).toContain(String.raw`firstLine.includes("\u0000")`);
    const guard = (firstLine: string): string | null =>
      firstLine.length > 0 && !firstLine.includes("\u0000") ? firstLine : null;
    expect(guard(String.raw`C:\Program Files\claude\claude.exe`)).toBe(
      String.raw`C:\Program Files\claude\claude.exe`,
    );
    expect(guard("/usr/local/bin/claude\u0000injected")).toBeNull();
    expect(guard("")).toBeNull();
  });

  it("module source never returns raw output fields from a report", () => {
    const source = readFileSync(new URL("./provider-availability.ts", import.meta.url), "utf8");
    const reportInterface = source.slice(
      source.indexOf("export interface ExternalProviderAvailability"),
      source.indexOf("export interface ExternalProviderCatalogItem"),
    );
    expect(reportInterface).not.toContain("stdout");
    expect(reportInterface).not.toContain("stderr");
    expect(reportInterface).not.toContain("raw");
    expect(reportInterface).not.toContain("token");
    expect(reportInterface).not.toContain("credential");
    expect(reportInterface).not.toContain("apiKey");
  });
});
