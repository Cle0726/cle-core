import { describe, expect, it } from "vitest";
import {
  approvalWhen,
  currentApprovalLevel,
  isMetreZhLocale,
  localizeExpirySubtitle,
  localizeMetaLabel,
  localizeMetaValue,
  resolveUnlock,
  unlockDialogView,
} from "./metre-perm-controller.ts";

describe("metre-perm-controller", () => {
  it("only re-skins zh-CN", () => {
    expect(isMetreZhLocale("zh-CN")).toBe(true);
    expect(isMetreZhLocale("en")).toBe(false);
  });

  it("localizes expiry subtitle like the legacy injection", () => {
    expect(localizeExpirySubtitle("5m 后过期", "zh-CN")).toBe("5 分钟后过期");
    expect(localizeExpirySubtitle("30s 后过期", "zh-CN")).toBe("30 秒后过期");
    expect(localizeExpirySubtitle("2h 后过期", "zh-CN")).toBe("2 小时后过期");
    expect(localizeExpirySubtitle("已过期", "zh-CN")).toBe("已过期");
    expect(localizeExpirySubtitle("soon", "zh-CN")).toBe("soon");
    expect(localizeExpirySubtitle("expires in 5m", "en")).toBe("expires in 5m");
  });

  it("aliases meta labels and values only for zh-CN", () => {
    expect(localizeMetaLabel("CWD", "zh-CN")).toBe("工作目录");
    expect(localizeMetaLabel("已解析", "zh-CN")).toBe("实际程序");
    expect(localizeMetaLabel("主机", "zh-CN")).toBe("主机");
    expect(localizeMetaLabel("CWD", "en")).toBe("CWD");
    expect(localizeMetaValue("安全", "allowlist", "zh-CN")).toBe("只跑允许清单里的");
    expect(localizeMetaValue("询问策略", "on-miss", "zh-CN")).toBe("不在清单里就问");
    expect(localizeMetaValue("安全", "other", "zh-CN")).toBe("other");
    expect(localizeMetaValue("安全", "allowlist", "en")).toBe("allowlist");
  });

  it("maps approvals file to a level", () => {
    expect(currentApprovalLevel({})?.id).toBe("auto");
    expect(currentApprovalLevel({ security: "allowlist", ask: "on-miss" })?.id).toBe("ask");
    expect(currentApprovalLevel({ security: "deny" })?.id).toBe("off");
    expect(currentApprovalLevel({ security: "full", ask: "on-miss" })).toBeNull();
  });

  it("formats approval times", () => {
    const now = new Date(2026, 11, 8, 12, 0);
    expect(approvalWhen(new Date(2026, 11, 8, 9, 5).getTime(), now)).toBe("09:05");
    expect(approvalWhen(new Date(2026, 11, 7, 9, 5).getTime(), now)).toBe("12 月 7 日 09:05");
  });

  it("derives unlock dialog state and outcomes", () => {
    const view = unlockDialogView({
      configured: true,
      lockedUntil: 100_000,
      busy: false,
      now: 40_000,
      errorText: "",
    });
    expect(view.disabled).toBe(true);
    expect(view.cooldownActive).toBe(true);
    expect(view.errorText).toBe("输错次数过多，请等 1 分 0 秒 后再试。");
    expect(resolveUnlock({ ok: true }, 0).outcome.kind).toBe("unlocked");
    const cd = resolveUnlock({ code: "COOLDOWN", lockedUntil: 70_000 }, 10_000);
    expect(cd.outcome.kind).toBe("cooldown");
    expect(cd.waitText).toBe("1 分 0 秒");
    expect(resolveUnlock({ error: "x", remainingAttempts: 2 }, 0).outcome).toEqual({
      kind: "wrong-password",
      errorText: "x（连续错 5 次需等待 10 分钟，还剩 2 次）",
    });
  });
});
