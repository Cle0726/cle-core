/** C.le. coverage for Super Pinkie patch apply-context-budget (K3 #18). */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyAgentCompactionSettingsFromConfig } from "./agent-settings.js";
import {
  compactionBudget,
  contextBreakdown,
  sessionContextWindow,
} from "./pinkie-context-budget.js";
import { shouldCompact } from "./sessions/compaction/compaction.js";

let stateRoot = "";

function writePolicy(policy: Record<string, unknown>) {
  fs.writeFileSync(path.join(stateRoot, "context-policy.json"), JSON.stringify(policy));
}

function settingsManager(reserve: number, keep: number) {
  return {
    getCompactionReserveTokens: () => reserve,
    getCompactionKeepRecentTokens: () => keep,
    applyOverrides: vi.fn(),
  };
}

beforeEach(() => {
  stateRoot = fs.mkdtempSync(path.join(os.tmpdir(), "pinkie-context-budget-"));
  vi.stubEnv("PINKIE_STATE_ROOT", stateRoot);
});

afterEach(() => {
  vi.unstubAllEnvs();
  fs.rmSync(stateRoot, { recursive: true, force: true });
});

describe("C.le. relative context budget (apply-context-budget)", () => {
  it("uses the built-in 85% trigger and 60% target without a policy file", () => {
    expect(compactionBudget(100_000)).toEqual({
      window: 100_000,
      threshold: 85_000,
      reserve: 15_000,
      keepRecent: 30_000,
      targetRatio: 0.6,
      triggerRatio: 0.85,
    });
    // Unknown window -> the one-million fallback.
    expect(compactionBudget(undefined)).toMatchObject({
      window: 1_000_000,
      threshold: 850_000,
      reserve: 150_000,
    });
    expect(compactionBudget(0).window).toBe(1_000_000);
  });

  it("keeps a shorter tail on windows up to 256K so compaction does not fire again at once", () => {
    // The kernel port had dropped this rule; 128K and 200K models compacted over and over.
    for (const window of [128_000, 176_000, 200_000, 256_000]) {
      const budget = compactionBudget(window);
      expect(budget.keepRecent).toBe(Math.floor(window * 0.3));
      expect(budget.threshold - budget.keepRecent).toBeGreaterThan(window / 2);
    }
    expect(compactionBudget(256_001).keepRecent).toBe(Math.floor(256_001 * 0.6));
    expect(compactionBudget(1_000_000).keepRecent).toBe(600_000);
  });

  it("reads context-policy.json from PINKIE_STATE_ROOT and ignores out-of-range values", () => {
    writePolicy({ triggerRatio: 0.7, targetRatio: 0.5, unknownContextWindow: 400_000 });
    expect(compactionBudget(100_000)).toEqual({
      window: 100_000,
      threshold: 70_000,
      reserve: 30_000,
      keepRecent: 30_000,
      targetRatio: 0.5,
      triggerRatio: 0.7,
    });
    expect(compactionBudget(undefined).window).toBe(400_000);

    writePolicy({ triggerRatio: 0.99, targetRatio: 0.9, unknownContextWindow: -1 });
    expect(compactionBudget(100_000)).toMatchObject({ threshold: 85_000, targetRatio: 0.6 });
    expect(compactionBudget(undefined).window).toBe(1_000_000);

    fs.writeFileSync(path.join(stateRoot, "context-policy.json"), "{not json");
    expect(compactionBudget(100_000).threshold).toBe(85_000);
  });

  it("sets the embedded reserve and recent tail from the relative budget, not configured floors", () => {
    const manager = settingsManager(16_384, 20_000);
    const result = applyAgentCompactionSettingsFromConfig({
      settingsManager: manager,
      cfg: {
        agents: {
          defaults: {
            compaction: {
              reserveTokens: 50_000,
              reserveTokensFloor: 50_000,
              keepRecentTokens: 200_000,
            },
          },
        },
      },
      contextTokenBudget: 200_000,
    });

    // 200 000 window: trigger 170 000, reserve 30 000, recent tail capped to 30% on a small window (60 000).
    expect(result.compaction).toEqual({ reserveTokens: 30_000, keepRecentTokens: 60_000 });
    expect(manager.applyOverrides).toHaveBeenCalledWith({
      compaction: { reserveTokens: 30_000, keepRecentTokens: 60_000 },
    });
    expect(shouldCompact(170_000, 200_000, { enabled: true, ...result.compaction })).toBe(false);
    expect(shouldCompact(170_001, 200_000, { enabled: true, ...result.compaction })).toBe(true);
  });

  it("follows a configured triggerRatio for the embedded reserve", () => {
    writePolicy({ triggerRatio: 0.7 });
    const result = applyAgentCompactionSettingsFromConfig({
      settingsManager: settingsManager(16_384, 20_000),
      contextTokenBudget: 100_000,
    });

    expect(result.compaction).toEqual({ reserveTokens: 30_000, keepRecentTokens: 20_000 });
  });

  it("still keeps small-context models from compacting at token one (guard)", () => {
    const result = applyAgentCompactionSettingsFromConfig({
      settingsManager: settingsManager(16_384, 20_000),
      contextTokenBudget: 4_000,
    });

    expect(result.compaction.reserveTokens).toBeLessThanOrEqual(2_000);
    expect(shouldCompact(1, 4_000, { enabled: true, ...result.compaction })).toBe(false);
  });

  it("resolves a row's window from the selected model's declaration first", () => {
    const cfg = {
      models: {
        providers: { openai: { models: [{ id: "gpt-x", contextWindow: 400_000 }] } },
      },
    };
    const session = {
      key: "agent:main:main",
      modelProvider: "openai",
      model: "gpt-x",
      contextTokens: 128_000,
    };

    expect(sessionContextWindow(session, cfg, 200_000)).toBe(400_000);
    expect(sessionContextWindow({ ...session, model: "openai/gpt-x" }, cfg, 200_000)).toBe(400_000);
    expect(
      sessionContextWindow(
        session,
        { ...cfg, agents: { list: [{ id: "main", contextTokens: 200_000 }] } },
        undefined,
      ),
    ).toBe(200_000);
    expect(sessionContextWindow({ ...session, model: "other" }, cfg, 200_000)).toBe(128_000);
    expect(sessionContextWindow({ key: "agent:main:x" }, cfg, 200_000)).toBe(200_000);
    expect(sessionContextWindow({ key: "agent:main:x" }, cfg, undefined)).toBeUndefined();
  });

  it("summarises the last run's system prompt report by category", () => {
    expect(contextBreakdown({ source: "estimate" })).toBeUndefined();
    expect(contextBreakdown(undefined)).toBeUndefined();
    expect(
      contextBreakdown({
        source: "run",
        generatedAt: 1_700,
        systemPrompt: { projectContextChars: 3_000, nonProjectContextChars: 5_000 },
        skills: { promptChars: 1_200, entries: [{}, {}] },
        tools: { schemaChars: 4_000, listChars: 500, entries: [{}, {}, {}] },
        injectedWorkspaceFiles: [{ name: "a" }, { name: "b", missing: true }],
      }),
    ).toEqual({
      rules: 3_800,
      files: 3_000,
      skills: 1_200,
      tools: 4_500,
      toolCount: 3,
      skillCount: 2,
      fileCount: 1,
      at: 1_700,
    });
  });
});
