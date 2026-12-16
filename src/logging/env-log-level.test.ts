// Env log level tests cover OPENCLAW_LOG_LEVEL parsing and one-time invalid warnings.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resolveEnvLogLevelOverride } from "./env-log-level.js";
import { loggingState } from "./state.js";

describe("resolveEnvLogLevelOverride", () => {
  let original: string | undefined;
  let stderr: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    original = process.env.OPENCLAW_LOG_LEVEL;
    loggingState.invalidEnvLogLevelValue = null;
    stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
  });

  afterEach(() => {
    stderr.mockRestore();
    if (original === undefined) {
      delete process.env.OPENCLAW_LOG_LEVEL;
    } else {
      process.env.OPENCLAW_LOG_LEVEL = original;
    }
    loggingState.invalidEnvLogLevelValue = null;
  });

  it("returns undefined when unset or blank", () => {
    delete process.env.OPENCLAW_LOG_LEVEL;
    expect(resolveEnvLogLevelOverride()).toBeUndefined();
    process.env.OPENCLAW_LOG_LEVEL = "   ";
    expect(resolveEnvLogLevelOverride()).toBeUndefined();
    expect(stderr).not.toHaveBeenCalled();
  });

  it("parses a valid level with surrounding whitespace", () => {
    process.env.OPENCLAW_LOG_LEVEL = " debug ";
    expect(resolveEnvLogLevelOverride()).toBe("debug");
    expect(stderr).not.toHaveBeenCalled();
  });

  it("warns once per distinct invalid value", () => {
    process.env.OPENCLAW_LOG_LEVEL = "loud";
    expect(resolveEnvLogLevelOverride()).toBeUndefined();
    expect(resolveEnvLogLevelOverride()).toBeUndefined();
    expect(stderr).toHaveBeenCalledTimes(1);
    expect(String(stderr.mock.calls[0]?.[0])).toContain('OPENCLAW_LOG_LEVEL="loud"');
    process.env.OPENCLAW_LOG_LEVEL = "louder";
    resolveEnvLogLevelOverride();
    expect(stderr).toHaveBeenCalledTimes(2);
  });

  it("resets the invalid marker after a valid value", () => {
    process.env.OPENCLAW_LOG_LEVEL = "loud";
    resolveEnvLogLevelOverride();
    process.env.OPENCLAW_LOG_LEVEL = "info";
    expect(resolveEnvLogLevelOverride()).toBe("info");
    expect(loggingState.invalidEnvLogLevelValue).toBeNull();
    process.env.OPENCLAW_LOG_LEVEL = "loud";
    resolveEnvLogLevelOverride();
    expect(stderr).toHaveBeenCalledTimes(2);
  });
});
