import { describe, expect, it } from "vitest";
import {
  APPROVAL_LEVELS,
  approvalLevelOf,
  clip,
  formatMoney,
  formatTokens,
  formatWhen,
  metaFieldAlias,
  parseExpirySubtitle,
  planCounts,
  quotaStatusTone,
  rankQuotaWindow,
  type PlanSummary,
  type QuotaWindow,
} from "./metre-perm.ts";

describe("K8F-2 metre-perm: APPROVAL_LEVELS / approvalLevelOf", () => {
  it("exposes exactly the three P2 levels in order", () => {
    expect(APPROVAL_LEVELS.map((l) => l.id)).toEqual(["auto", "ask", "off"]);
  });

  it("maps a security/ask pair back to its level id", () => {
    expect(approvalLevelOf({ security: "full", ask: "off" })).toBe("auto");
    expect(approvalLevelOf({ security: "allowlist", ask: "on-miss" })).toBe("ask");
    expect(approvalLevelOf({ security: "deny", ask: "off" })).toBe("off");
  });

  it("falls back to custom for an unrecognized combination", () => {
    expect(approvalLevelOf({ security: "full", ask: "always" })).toBe("custom");
    expect(approvalLevelOf({ security: "deny", ask: "always" })).toBe("custom");
  });

  it("defaults to auto (full/off) when nothing is given, matching the injection's own fallback", () => {
    expect(approvalLevelOf({})).toBe("auto");
  });

  it("reads agents.metre over defaults, and defaults over nothing", () => {
    expect(
      approvalLevelOf({
        agentsMetreSecurity: "deny",
        agentsMetreAsk: "off",
        defaultSecurity: "full",
        defaultAsk: "off",
      }),
    ).toBe("off");
    expect(approvalLevelOf({ defaultSecurity: "allowlist", defaultAsk: "on-miss" })).toBe("ask");
  });
});

describe("K8F-2 metre-perm: clip", () => {
  it("passes short text through untouched", () => {
    expect(clip("hello", 10)).toBe("hello");
  });

  it("collapses whitespace before measuring length", () => {
    expect(clip("a   b\n\nc", 20)).toBe("a b c");
  });

  it("truncates by codepoint count and appends an ellipsis", () => {
    expect(clip("abcdefgh", 4)).toBe("abcd…");
  });

  it("counts a surrogate-pair emoji as one unit", () => {
    const text = "\u{1F600}\u{1F600}\u{1F600}\u{1F600}\u{1F600}"; // 5 emoji
    expect(clip(text, 3)).toBe("\u{1F600}\u{1F600}\u{1F600}…");
  });
});

describe("K8F-2 metre-perm: formatWhen", () => {
  it("renders just a time for today", () => {
    const now = new Date();
    now.setHours(9, 5, 0, 0);
    expect(formatWhen(now.getTime(), now)).toBe("09:05");
  });

  it("renders month/day plus time for another day", () => {
    const today = new Date(2026, 11, 5, 10, 0);
    const other = new Date(2026, 11, 3, 14, 30);
    expect(formatWhen(other.getTime(), today)).toBe("12 月 3 日 14:30");
  });

  it("returns empty string for a non-finite timestamp", () => {
    expect(formatWhen(Number.NaN, new Date())).toBe("");
  });
});

describe("K8F-2 metre-perm: formatTokens / formatMoney", () => {
  it("formats token counts with k/M suffixes", () => {
    expect(formatTokens(500)).toBe("500");
    expect(formatTokens(1500)).toBe("1.5k");
    expect(formatTokens(2_500_000)).toBe("2.5M");
    expect(formatTokens(Number.NaN)).toBe("—");
  });

  it("formats money with 2 or 3 decimals depending on magnitude", () => {
    expect(formatMoney(1.5)).toBe("$1.50");
    expect(formatMoney(0.055)).toBe("$0.055");
    expect(formatMoney(Number.NaN)).toBe("—");
  });
});

describe("K8F-2 metre-perm: metaFieldAlias (approval-card Chinese aliases)", () => {
  it("aliases known detail-row keys and values", () => {
    expect(metaFieldAlias("key", "CWD")).toBe("工作目录");
    expect(metaFieldAlias("key", "cwd")).toBe("工作目录");
    expect(metaFieldAlias("key", "已解析")).toBe("实际程序");
    expect(metaFieldAlias("安全", "full")).toBe("不限");
    expect(metaFieldAlias("安全", "allowlist")).toBe("只跑允许清单里的");
    expect(metaFieldAlias("安全", "deny")).toBe("不跑命令");
    expect(metaFieldAlias("询问策略", "off")).toBe("不问");
    expect(metaFieldAlias("询问策略", "on-miss")).toBe("不在清单里就问");
    expect(metaFieldAlias("询问策略", "always")).toBe("每次都问");
    expect(metaFieldAlias("代理", "metre")).toBe("Metre");
  });

  it("returns empty string for an unknown key or value", () => {
    expect(metaFieldAlias("unknown-key", "x")).toBe("");
    expect(metaFieldAlias("安全", "unknown-value")).toBe("");
  });
});

describe("K8F-2 metre-perm: parseExpirySubtitle", () => {
  it("parses the native expiry subtitle and gives a Chinese unit", () => {
    expect(parseExpirySubtitle("30s")).toBe("30 秒后过期");
    expect(parseExpirySubtitle("expires in 5m")).toBe("5 分钟后过期");
    expect(parseExpirySubtitle("2h")).toBe("2 小时后过期");
    expect(parseExpirySubtitle("30s 后过期")).toBe("30 秒后过期");
    expect(parseExpirySubtitle("5m 后过期")).toBe("5 分钟后过期");
    expect(parseExpirySubtitle("2h 后过期")).toBe("2 小时后过期");
  });

  it("recognizes already-expired text in either language", () => {
    expect(parseExpirySubtitle("expired")).toBe("已过期");
    expect(parseExpirySubtitle("已过期")).toBe("已过期");
  });

  it("returns empty string for unrecognized text", () => {
    expect(parseExpirySubtitle("something else")).toBe("");
    expect(parseExpirySubtitle("")).toBe("");
  });
});

function plan(items: Array<{ status?: string; text?: string }>): PlanSummary | null {
  return { items: items.map((i) => ({ status: i.status ?? "pending", text: i.text ?? "" })) };
}

describe("K8F-2 metre-perm: planCounts", () => {
  it("counts total/done and finds the in-progress item's text", () => {
    const summary = plan([
      { status: "completed" },
      { status: "in_progress", text: "正在做的事" },
      { status: "pending" },
    ]);
    expect(planCounts(summary)).toEqual({ total: 3, done: 1, now: "正在做的事" });
  });

  it("returns zeroes and empty now for a null or empty plan", () => {
    expect(planCounts(null)).toEqual({ total: 0, done: 0, now: "" });
    expect(planCounts(plan([]))).toEqual({ total: 0, done: 0, now: "" });
  });
});

function qw(remaining: number, extra: Partial<QuotaWindow> = {}): QuotaWindow {
  return { provider: "p", label: "l", remaining, resetAt: null, ...extra };
}

describe("K8F-2 metre-perm: rankQuotaWindow / quotaStatusTone", () => {
  it("picks the window with the least remaining percent", () => {
    expect(rankQuotaWindow(qw(50), qw(10))).toStrictEqual(qw(10));
    expect(rankQuotaWindow(null, qw(10))).toStrictEqual(qw(10));
    expect(rankQuotaWindow(qw(10), null)).toStrictEqual(qw(10));
  });

  it("derives danger/warn/normal tone from remaining percent", () => {
    expect(quotaStatusTone(5)).toBe("danger");
    expect(quotaStatusTone(10)).toBe("danger");
    expect(quotaStatusTone(20)).toBe("warn");
    expect(quotaStatusTone(25)).toBe("warn");
    expect(quotaStatusTone(50)).toBe("");
    expect(quotaStatusTone(null)).toBe("");
  });
});
