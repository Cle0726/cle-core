// External engine adapters must not start any process while they are only
// being constructed (engine menu listing, provider registry warm-up): a
// process may start only once a turn is requested. Covers both the injected
// launchers and the modules' own node:child_process fallbacks.
import { describe, expect, it, vi } from "vitest";

const defaultLaunchers = vi.hoisted(() => {
  const fail = (name: string) =>
    Object.assign(
      (..._args: unknown[]) => {
        throw new Error(`unexpected default ${name} during construction`);
      },
      { launcherName: name },
    );
  return {
    spawn: vi.fn(fail("spawn")),
    spawnSync: vi.fn(fail("spawnSync")),
    exec: vi.fn(fail("exec")),
    execFile: vi.fn(fail("execFile")),
    execFileSync: vi.fn(fail("execFileSync")),
    execSync: vi.fn(fail("execSync")),
    fork: vi.fn(fail("fork")),
  };
});

vi.mock("node:child_process", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:child_process")>();
  return { ...actual, ...defaultLaunchers, default: { ...actual, ...defaultLaunchers } };
});

const { createAntigravityAdapter } = await import("./antigravity.js");
const { createClaudeAdapter } = await import("./claude.js");
const { createCodexAdapter } = await import("./codex.js");

describe("external adapter construction", () => {
  it("does not invoke injected process launchers before any turn is requested", () => {
    const spawn = vi.fn(() => {
      throw new Error("unexpected process launch");
    });
    const watchdog = vi.fn(() => {
      throw new Error("unexpected watchdog launch");
    });
    createClaudeAdapter({ spawnImpl: spawn, spawnWatchdogImpl: watchdog });
    createCodexAdapter({ spawnImpl: spawn });
    createAntigravityAdapter({ spawnImpl: spawn });
    expect(spawn).not.toHaveBeenCalled();
    expect(watchdog).not.toHaveBeenCalled();
  });

  it("does not fall back to node:child_process while constructing with default options", async () => {
    // Guard against a vacuous pass: the adapters' module graph must see the mock.
    const childProcess = await import("node:child_process");
    expect(childProcess.spawn).toBe(defaultLaunchers.spawn);
    createClaudeAdapter({});
    createCodexAdapter({});
    createAntigravityAdapter({});
    for (const launcher of Object.values(defaultLaunchers)) {
      expect(launcher).not.toHaveBeenCalled();
    }
  });
});
