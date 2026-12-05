import { describe, expect, it } from "vitest";
import { isUsagePath, normalizeUsageResult, translateUsageText } from "./metre-usage.js";
import type { UsageResultLike } from "./metre-usage.js";

describe("isUsagePath", () => {
  it("matches the bare usage route", () => {
    expect(isUsagePath("/usage")).toBe(true);
  });

  it("matches a usage route followed by a path segment", () => {
    expect(isUsagePath("/usage/daily")).toBe(true);
  });

  it("matches a usage route followed by a query string or hash", () => {
    expect(isUsagePath("/usage?x=1")).toBe(true);
    expect(isUsagePath("/usage#top")).toBe(true);
  });

  it("does not match a path that merely starts with the word usage", () => {
    expect(isUsagePath("/usageless")).toBe(false);
  });

  it("does not match an unrelated path", () => {
    expect(isUsagePath("/chat")).toBe(false);
    expect(isUsagePath("")).toBe(false);
  });
});

describe("translateUsageText", () => {
  it("replaces openclaw case-insensitively", () => {
    expect(translateUsageText("openclaw session")).toBe("本机网关 session");
    expect(translateUsageText("OpenClaw")).toBe("本机网关");
  });

  it("replaces gateway-injected case-insensitively", () => {
    expect(translateUsageText("Gateway-Injected session")).toBe("本机网关 session");
  });

  it("replaces the average-token-per-message phrase allowing internal whitespace", () => {
    expect(translateUsageText("平均TOKEN/消息")).toBe("平均词元 / 消息");
    expect(translateUsageText("平均 token / 消息")).toBe("平均词元 / 消息");
  });

  it("replaces a numeric tok count with 词元", () => {
    expect(translateUsageText("12 tok")).toBe("12 词元");
    expect(translateUsageText("3.5 TOK")).toBe("3.5 词元");
  });

  it("leaves unrelated text unchanged", () => {
    expect(translateUsageText("hello world")).toBe("hello world");
  });

  it("applies all replacements together in one pass", () => {
    expect(translateUsageText("openclaw: 平均TOKEN/消息 12 tok")).toBe(
      "本机网关: 平均词元 / 消息 12 词元",
    );
  });
});

describe("normalizeUsageResult", () => {
  it("fills in an empty sessions array when sessions is missing", () => {
    const result: UsageResultLike = { usage: { total: 1 } };
    expect(normalizeUsageResult(result)).toEqual({ usage: { total: 1 }, sessions: [] });
  });

  it("fills in an empty sessions array when sessions is present but not an array", () => {
    const result: UsageResultLike = { sessions: { oops: true } };
    expect(normalizeUsageResult(result)).toEqual({ sessions: [] });
  });

  it("returns the same reference unchanged when sessions is already an array", () => {
    const sessions = [{ id: "a" }];
    const result: UsageResultLike = { sessions };
    expect(normalizeUsageResult(result)).toBe(result);
    expect(result.sessions).toBe(sessions);
  });

  it("returns the input unchanged when it is not an object (null)", () => {
    expect(normalizeUsageResult(null as unknown as UsageResultLike)).toBe(null);
  });

  it("returns the input unchanged when it is not an object (undefined)", () => {
    expect(normalizeUsageResult(undefined as unknown as UsageResultLike)).toBe(undefined);
  });
});
