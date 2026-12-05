import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { sessionTotalLine, sessionTotals, usageLine } from "./chat-usage.ts";
import type { ChatUsageMessage } from "./chat-usage.ts";

const cssPath = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../styles/chat-usage.css",
);

describe("usageLine", () => {
  it("returns null for missing or invalid usage", () => {
    expect(usageLine(null)).toBeNull();
    expect(usageLine(undefined)).toBeNull();
    expect(usageLine({})).toBeNull();
  });

  it("includes only present fields, in input/output/cacheRead/cacheWrite order", () => {
    expect(usageLine({ input: 12300, output: 845 })).toBe("输入 12.3k · 输出 845");
  });

  it("skips missing fields instead of showing a placeholder", () => {
    const line = usageLine({ output: 845 });
    expect(line).toBe("输出 845");
    expect(line).not.toContain("—");
  });

  it("adds a cache hit rate only once a total input figure is available", () => {
    expect(usageLine({ input: 9000, cacheRead: 1000 })).toBe("输入 9k · 缓存读 1k");
    expect(usageLine({ input: 9000, cacheRead: 1000, cacheWrite: 0 })).toBe(
      "输入 9k · 缓存读 1k (10%) · 缓存写 0",
    );
  });

  it("omits the rate when the total input figure is zero", () => {
    expect(usageLine({ input: 0, cacheRead: 0, cacheWrite: 0 })).toBe(
      "输入 0 · 缓存读 0 · 缓存写 0",
    );
  });

  it("shows cacheWrite without a rate", () => {
    expect(usageLine({ cacheWrite: 500 })).toBe("缓存写 500");
  });

  it("formats thousands and millions, trimming a trailing .0", () => {
    expect(usageLine({ input: 1000 })).toBe("输入 1k");
    expect(usageLine({ input: 1500000 })).toBe("输入 1.5M");
    expect(usageLine({ input: 42 })).toBe("输入 42");
  });
});

describe("sessionTotals", () => {
  it("returns null for a non-array", () => {
    expect(sessionTotals(null)).toBeNull();
    expect(sessionTotals(undefined)).toBeNull();
  });

  it("returns null when no assistant message carries usage", () => {
    const messages: ChatUsageMessage[] = [{ role: "user", usage: { input: 10 } }];
    expect(sessionTotals(messages)).toBeNull();
  });

  it("sums only assistant-role usage, ignoring user messages", () => {
    const messages: ChatUsageMessage[] = [
      { role: "user", usage: { input: 999 } },
      { role: "assistant", usage: { input: 100, output: 20 } },
      { role: "assistant", usage: { input: 50, output: 5 } },
    ];
    const totals = sessionTotals(messages);
    expect(totals).not.toBeNull();
    expect(totals?.input).toBe(150);
    expect(totals?.output).toBe(25);
  });

  it("keeps the cache hit rate null when no cache field was ever seen (not 0%)", () => {
    const messages: ChatUsageMessage[] = [{ role: "assistant", usage: { input: 100, output: 20 } }];
    const totals = sessionTotals(messages);
    expect(totals?.rate).toBeNull();
  });

  it("computes the cache hit rate once a cache field is seen", () => {
    const messages: ChatUsageMessage[] = [
      { role: "assistant", usage: { input: 80, cacheRead: 20, cacheWrite: 0 } },
    ];
    const totals = sessionTotals(messages);
    expect(totals?.rate).toBeCloseTo(0.2);
  });
});

describe("sessionTotalLine", () => {
  it("returns null when sessionTotals is null", () => {
    expect(sessionTotalLine([])).toBeNull();
  });

  it("formats the session summary and omits the rate when absent", () => {
    const messages: ChatUsageMessage[] = [
      { role: "assistant", usage: { input: 1000, output: 500 } },
    ];
    expect(sessionTotalLine(messages)).toBe("本会话 输入 1k · 输出 500");
  });

  it("includes the cache hit rate when present", () => {
    const messages: ChatUsageMessage[] = [
      { role: "assistant", usage: { input: 8000, output: 500, cacheRead: 2000, cacheWrite: 0 } },
    ];
    expect(sessionTotalLine(messages)).toBe("本会话 输入 8k · 输出 500 · 缓存命中 20%");
  });
});

describe("chat-usage.css hygiene", () => {
  const css = readFileSync(cssPath, "utf8");

  it("never uses !important", () => {
    expect(css).not.toContain("!important");
  });

  it("never uses light-dark(", () => {
    expect(css).not.toContain("light-dark(");
  });
});
