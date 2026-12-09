import { describe, expect, it } from "vitest";
import { stripStaleAssistantUsageBeforeLatestCompaction } from "./compaction-usage.js";

const usage = (n: number) => ({ input: n, output: n, totalTokens: n * 2 });
// biome-ignore lint/suspicious/noExplicitAny: loose message fixtures
const asMsgs = (m: unknown[]) => m as any[];

describe("stripStaleAssistantUsageBeforeLatestCompaction", () => {
  it("returns the same array when there is no compaction summary", () => {
    const messages = asMsgs([{ role: "assistant", usage: usage(5), timestamp: 1 }]);
    expect(stripStaleAssistantUsageBeforeLatestCompaction(messages)).toBe(messages);
  });

  it("zeroes assistant usage when summary is missing and option requests it", () => {
    const messages = asMsgs([{ role: "assistant", usage: usage(5), timestamp: 1 }]);
    const out = stripStaleAssistantUsageBeforeLatestCompaction(messages, {
      whenMissingCompactionSummary: "zeroAssistantUsage",
    });
    expect(out).not.toBe(messages);
    expect(out[0].usage.input).toBe(0);
    expect(out[0].usage.cost.total).toBe(0);
    expect(messages[0].usage.input).toBe(5);
  });

  it("zeroes usage older than the compaction timestamp, keeps newer", () => {
    const messages = asMsgs([
      { role: "assistant", usage: usage(5), timestamp: 100 },
      { role: "compactionSummary", timestamp: 200 },
      { role: "assistant", usage: usage(7), timestamp: 300 },
    ]);
    const out = stripStaleAssistantUsageBeforeLatestCompaction(messages);
    expect(out[0].usage.input).toBe(0);
    expect(out[2].usage.input).toBe(7);
  });

  it("treats equal timestamps as stale and parses ISO string timestamps", () => {
    const messages = asMsgs([
      { role: "compactionSummary", timestamp: "2026-01-01T00:00:00Z" },
      { role: "assistant", usage: usage(3), timestamp: Date.parse("2026-01-01T00:00:00Z") },
    ]);
    const out = stripStaleAssistantUsageBeforeLatestCompaction(messages);
    expect(out[1].usage.input).toBe(0);
  });

  it("falls back to ordering when timestamps are missing", () => {
    const messages = asMsgs([
      { role: "assistant", usage: usage(4) },
      { role: "compactionSummary" },
      { role: "assistant", usage: usage(6) },
    ]);
    const out = stripStaleAssistantUsageBeforeLatestCompaction(messages);
    expect(out[0].usage.input).toBe(0);
    expect(out[2].usage.input).toBe(6);
  });

  it("uses the latest compaction summary", () => {
    const messages = asMsgs([
      { role: "compactionSummary", timestamp: 10 },
      { role: "assistant", usage: usage(2), timestamp: 50 },
      { role: "compactionSummary", timestamp: 100 },
    ]);
    const out = stripStaleAssistantUsageBeforeLatestCompaction(messages);
    expect(out[1].usage.input).toBe(0);
  });

  it("returns the input when nothing changed", () => {
    const messages = asMsgs([
      { role: "assistant", timestamp: 1 },
      { role: "compactionSummary", timestamp: 5 },
    ]);
    expect(stripStaleAssistantUsageBeforeLatestCompaction(messages)).toBe(messages);
  });

  it("mutates in place when mutate is true", () => {
    const messages = asMsgs([
      { role: "assistant", usage: usage(9), timestamp: 1 },
      { role: "compactionSummary", timestamp: 5 },
    ]);
    const out = stripStaleAssistantUsageBeforeLatestCompaction(messages, { mutate: true });
    expect(out).toBe(messages);
    expect(messages[0].usage.input).toBe(0);
  });
});
