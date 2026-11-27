/** C.le. coverage for Super Pinkie patch apply-context-budget (K3 #18): flush/preflight gates. */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { shouldRunMemoryFlush, shouldRunPreflightCompaction } from "./memory-flush.js";

let stateRoot = "";

beforeEach(() => {
  stateRoot = fs.mkdtempSync(path.join(os.tmpdir(), "pinkie-context-gate-"));
  vi.stubEnv("PINKIE_STATE_ROOT", stateRoot);
});

afterEach(() => {
  vi.unstubAllEnvs();
  fs.rmSync(stateRoot, { recursive: true, force: true });
});

describe("C.le. relative compaction trigger (apply-context-budget)", () => {
  it("triggers the memory flush at 85% of the window, not window - reserve - soft threshold", () => {
    const params = {
      contextWindowTokens: 100_000,
      reserveTokensFloor: 5_000,
      softThresholdTokens: 2_000,
    };
    // Old trigger 93 000; new trigger 85 000.
    expect(shouldRunMemoryFlush({ entry: { totalTokens: 86_000 }, ...params })).toBe(true);
    expect(shouldRunMemoryFlush({ entry: { totalTokens: 85_000 }, ...params })).toBe(true);
    expect(shouldRunMemoryFlush({ entry: { totalTokens: 84_999 }, ...params })).toBe(false);
  });

  it("does not flush early because of a large configured reserve", () => {
    // Old trigger 100 000 - 20 000 - 4 000 = 76 000.
    expect(
      shouldRunMemoryFlush({
        entry: { totalTokens: 80_000 },
        contextWindowTokens: 100_000,
        reserveTokensFloor: 20_000,
        softThresholdTokens: 4_000,
      }),
    ).toBe(false);
  });

  it("uses the same trigger for preflight compaction, also with a server-side compaction threshold", () => {
    const params = {
      contextWindowTokens: 100_000,
      reserveTokensFloor: 0,
      softThresholdTokens: 0,
      minimumThresholdTokens: 95_000,
    };
    // Old trigger max(100 000, 95 000) = 100 000; new trigger 85 000.
    expect(
      shouldRunPreflightCompaction({ entry: { totalTokens: 10 }, tokenCount: 90_000, ...params }),
    ).toBe(true);
    expect(
      shouldRunPreflightCompaction({ entry: { totalTokens: 10 }, tokenCount: 84_000, ...params }),
    ).toBe(false);
  });

  it("follows triggerRatio from context-policy.json", () => {
    fs.writeFileSync(
      path.join(stateRoot, "context-policy.json"),
      JSON.stringify({ triggerRatio: 0.7 }),
    );
    const params = {
      contextWindowTokens: 100_000,
      reserveTokensFloor: 5_000,
      softThresholdTokens: 2_000,
    };
    expect(shouldRunMemoryFlush({ entry: { totalTokens: 70_000 }, ...params })).toBe(true);
    expect(
      shouldRunPreflightCompaction({ entry: { totalTokens: 10 }, tokenCount: 69_999, ...params }),
    ).toBe(false);
  });

  it("still skips missing, stale and already-flushed entries (guard)", () => {
    const params = {
      contextWindowTokens: 100_000,
      reserveTokensFloor: 5_000,
      softThresholdTokens: 2_000,
    };
    expect(shouldRunMemoryFlush({ entry: undefined, ...params })).toBe(false);
    expect(
      shouldRunMemoryFlush({ entry: { totalTokens: 99_000, totalTokensFresh: false }, ...params }),
    ).toBe(false);
    expect(
      shouldRunMemoryFlush({
        entry: { totalTokens: 99_000, compactionCount: 2, memoryFlushCompactionCount: 2 },
        ...params,
      }),
    ).toBe(false);
    expect(shouldRunMemoryFlush({ entry: { totalTokens: 99_000 }, ...params })).toBe(true);
  });
});
