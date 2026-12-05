import { describe as suite, expect, it } from "vitest";
import { classifyUnlockResponse, dialogState, formatWait } from "./lock.ts";

suite("formatWait", () => {
  it("formats seconds only", () => {
    expect(formatWait(45_000)).toBe("45 秒");
  });

  it("formats minutes and seconds", () => {
    expect(formatWait(125_000)).toBe("2 分 5 秒");
  });

  it("formats hours, minutes and seconds", () => {
    expect(formatWait(3_725_000)).toBe("1 小时 2 分 5 秒");
  });

  it("rounds up partial seconds", () => {
    expect(formatWait(500)).toBe("1 秒");
  });

  it("floors non-positive or invalid input to 1 second", () => {
    expect(formatWait(0)).toBe("1 秒");
    expect(formatWait(-100)).toBe("1 秒");
    expect(formatWait(Number.NaN)).toBe("1 秒");
  });
});

suite("dialogState", () => {
  const base = { configured: true, lockedUntil: 0, busy: false, now: 1_000, errorText: "" };

  it("disables input when no developer password is configured, regardless of lock/busy state", () => {
    const s = dialogState({ ...base, configured: false, busy: true, lockedUntil: 999_999 });
    expect(s).toEqual({
      disabled: true,
      errorText: "当前正式版还没有设置开发者密码，暂时无法解锁。",
      cooldownActive: false,
    });
  });

  it("disables input and shows a countdown message during cooldown", () => {
    const s = dialogState({ ...base, lockedUntil: base.now + 65_000 });
    expect(s).toEqual({
      disabled: true,
      errorText: "输错次数过多，请等 1 分 5 秒 后再试。",
      cooldownActive: true,
    });
  });

  it("treats an already-expired lockedUntil as not in cooldown", () => {
    const s = dialogState({ ...base, lockedUntil: base.now - 1 });
    expect(s.cooldownActive).toBe(false);
    expect(s.disabled).toBe(false);
  });

  it("reflects busy state once idle and configured", () => {
    const s = dialogState({ ...base, busy: true });
    expect(s).toEqual({ disabled: true, errorText: "", cooldownActive: false });
  });

  it("clears a stale cooldown message once the cooldown ends", () => {
    const s = dialogState({ ...base, errorText: "输错次数过多，请等 10 秒 后再试。" });
    expect(s.errorText).toBe("");
  });

  it("preserves a non-cooldown error message (e.g. a wrong-password notice)", () => {
    const s = dialogState({ ...base, errorText: "开发者密码不正确。" });
    expect(s.errorText).toBe("开发者密码不正确。");
  });
});

suite("classifyUnlockResponse", () => {
  const now = 10_000;

  it("unlocked", () => {
    expect(classifyUnlockResponse({ ok: true }, now)).toEqual({ kind: "unlocked" });
  });

  it("cooldown via explicit code", () => {
    const res = { code: "COOLDOWN", lockedUntil: now + 5_000 };
    expect(classifyUnlockResponse(res, now)).toEqual({
      kind: "cooldown",
      lockedUntil: now + 5_000,
    });
  });

  it("cooldown inferred from a future lockedUntil even without the code", () => {
    const res = { lockedUntil: now + 1_000 };
    expect(classifyUnlockResponse(res, now)).toEqual({
      kind: "cooldown",
      lockedUntil: now + 1_000,
    });
  });

  it("not configured, default message", () => {
    expect(classifyUnlockResponse({ code: "NOT_CONFIGURED" }, now)).toEqual({
      kind: "not-configured",
      errorText: "当前正式版还没有设置开发者密码。",
    });
  });

  it("not configured, server-provided message wins", () => {
    const res = { code: "NOT_CONFIGURED", error: "自定义文案" };
    expect(classifyUnlockResponse(res, now)).toEqual({
      kind: "not-configured",
      errorText: "自定义文案",
    });
  });

  it("wrong password with remaining attempts appends the cooldown-warning suffix", () => {
    const res = { error: "密码错误", remainingAttempts: 3 };
    expect(classifyUnlockResponse(res, now)).toEqual({
      kind: "wrong-password",
      errorText: "密码错误（连续错 5 次需等待 10 分钟，还剩 3 次）",
    });
  });

  it("wrong password with remainingAttempts of 0 omits the suffix", () => {
    const res = { error: "密码错误", remainingAttempts: 0 };
    expect(classifyUnlockResponse(res, now)).toEqual({
      kind: "wrong-password",
      errorText: "密码错误",
    });
  });

  it("wrong password without a server message falls back to the default text", () => {
    expect(classifyUnlockResponse({}, now)).toEqual({
      kind: "wrong-password",
      errorText: "开发者密码不正确。",
    });
  });

  it("treats a null/undefined response as a plain wrong-password case", () => {
    expect(classifyUnlockResponse(null, now)).toEqual({
      kind: "wrong-password",
      errorText: "开发者密码不正确。",
    });
    expect(classifyUnlockResponse(undefined, now)).toEqual({
      kind: "wrong-password",
      errorText: "开发者密码不正确。",
    });
  });
});
