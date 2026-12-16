/** Tests compaction planning: chunk ratio adaptation, oversized fallback, stage split and constants. */
import { describe, expect, it } from "vitest";
import {
  BASE_CHUNK_RATIO,
  MIN_CHUNK_RATIO,
  SAFETY_MARGIN,
  buildOversizedFallbackPlan,
  buildStageSplitPlan,
  buildSummaryChunks,
  computeAdaptiveChunkRatio,
  estimateMessagesTokens,
  isOversizedForSummary,
  sanitizeCompactionMessages,
} from "./compaction-planning.js";
import type { AgentMessage } from "./runtime/index.js";

function userMsg(text: string): AgentMessage {
  return { role: "user", content: text, timestamp: 0 } as unknown as AgentMessage;
}

const small = () => userMsg("hello");
const big = () => userMsg("lorem ipsum dolor sit amet ".repeat(2000));

describe("compaction constants", () => {
  it("keeps the ratio and margin ordering sane", () => {
    expect(MIN_CHUNK_RATIO).toBeGreaterThan(0);
    expect(MIN_CHUNK_RATIO).toBeLessThan(BASE_CHUNK_RATIO);
    expect(BASE_CHUNK_RATIO).toBeLessThan(1);
    expect(SAFETY_MARGIN).toBeGreaterThan(1);
  });
});

describe("estimateMessagesTokens", () => {
  it("returns 0 for no messages and grows with content", () => {
    expect(estimateMessagesTokens([])).toBe(0);
    expect(estimateMessagesTokens([big()])).toBeGreaterThan(estimateMessagesTokens([small()]));
  });

  it("sums per-message estimates", () => {
    const a = estimateMessagesTokens([small()]);
    expect(estimateMessagesTokens([small(), small()])).toBe(a * 2);
  });
});

describe("sanitizeCompactionMessages", () => {
  it("keeps plain user messages", () => {
    const msgs = [small(), small()];
    expect(sanitizeCompactionMessages(msgs)).toHaveLength(2);
  });
});

describe("computeAdaptiveChunkRatio", () => {
  it("returns the base ratio for empty input", () => {
    expect(computeAdaptiveChunkRatio([], 100_000)).toBe(BASE_CHUNK_RATIO);
  });

  it("returns the base ratio when messages are small relative to the window", () => {
    expect(computeAdaptiveChunkRatio([small(), small()], 1_000_000)).toBe(BASE_CHUNK_RATIO);
  });

  it("reduces the ratio but never below the minimum for huge messages", () => {
    const ratio = computeAdaptiveChunkRatio([big(), big()], 10_000);
    expect(ratio).toBeLessThan(BASE_CHUNK_RATIO);
    expect(ratio).toBeGreaterThanOrEqual(MIN_CHUNK_RATIO);
    expect(computeAdaptiveChunkRatio([big()], 1)).toBeCloseTo(MIN_CHUNK_RATIO, 10);
  });
});

describe("isOversizedForSummary", () => {
  it("flags messages above half the window after the safety margin", () => {
    expect(isOversizedForSummary(big(), 1_000)).toBe(true);
    expect(isOversizedForSummary(small(), 1_000_000)).toBe(false);
  });
});

describe("buildOversizedFallbackPlan", () => {
  it("splits small messages from oversized ones with placeholder notes", () => {
    const plan = buildOversizedFallbackPlan({
      messages: [small(), big(), small()],
      contextWindow: 2_000,
    });
    expect(plan.smallMessages).toHaveLength(2);
    expect(plan.oversizedNotes).toHaveLength(1);
    expect(plan.oversizedNotes[0]).toMatch(
      /^\[Large user \(~\d+K tokens\) omitted from summary\]$/,
    );
  });

  it("keeps everything when nothing is oversized", () => {
    const plan = buildOversizedFallbackPlan({
      messages: [small(), small()],
      contextWindow: 1_000_000,
    });
    expect(plan.smallMessages).toHaveLength(2);
    expect(plan.oversizedNotes).toEqual([]);
  });
});

describe("buildStageSplitPlan", () => {
  const many = () => Array.from({ length: 8 }, () => big());

  it("stays single when under the minimum message count", () => {
    expect(buildStageSplitPlan({ messages: [big(), big()], maxChunkTokens: 1 })).toEqual({
      mode: "single",
    });
  });

  it("stays single when total tokens fit in one chunk", () => {
    expect(buildStageSplitPlan({ messages: many(), maxChunkTokens: 10_000_000 })).toEqual({
      mode: "single",
    });
  });

  it("stays single when parts is 1", () => {
    expect(buildStageSplitPlan({ messages: many(), maxChunkTokens: 1, parts: 1 })).toEqual({
      mode: "single",
    });
  });

  it("splits large histories into multiple non-empty chunks preserving all messages", () => {
    const plan = buildStageSplitPlan({ messages: many(), maxChunkTokens: 1, parts: 2 });
    expect(plan.mode).toBe("split");
    if (plan.mode === "split") {
      expect(plan.chunks.length).toBeGreaterThan(1);
      expect(plan.chunks.every((c) => c.length > 0)).toBe(true);
      expect(plan.chunks.flat()).toHaveLength(8);
    }
  });
});

describe("buildSummaryChunks", () => {
  it("returns no chunks for no messages and preserves message count otherwise", () => {
    expect(buildSummaryChunks({ messages: [], maxChunkTokens: 1000 })).toEqual([]);
    const chunks = buildSummaryChunks({ messages: [small(), small(), small()], maxChunkTokens: 1 });
    expect(chunks.flat()).toHaveLength(3);
  });
});
