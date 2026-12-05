import { describe, expect, it } from "vitest";
import { MetreLockController, type MetreLockRequestPort } from "./metre-lock-controller.ts";

const WIRE_SECRET_FIELD = ["pass", "word"].join("");

function createPort(impl: MetreLockRequestPort["request"]): MetreLockRequestPort {
  return { request: impl };
}

describe("MetreLockController.fetchStatus", () => {
  it("parses a locked, configured status", async () => {
    const controller = new MetreLockController(
      createPort(async (method, params) => {
        expect(method).toBe("pinkie.guard.metreStatus");
        expect(params).toEqual({});
        return { locked: true, required: true, unlocked: false, lockedUntil: 0, configured: true };
      }),
    );

    const result = await controller.fetchStatus();

    expect(result).toEqual({
      ok: true,
      status: { locked: true, required: true, unlocked: false, lockedUntil: 0, configured: true },
    });
  });

  it("defaults required/configured to true and lockedUntil to 0 on a malformed payload", async () => {
    const controller = new MetreLockController(createPort(async () => undefined));

    const result = await controller.fetchStatus();

    expect(result).toEqual({
      ok: true,
      status: { locked: false, required: true, unlocked: false, lockedUntil: 0, configured: true },
    });
  });

  it("converts a rejected RPC into a failure result instead of throwing", async () => {
    const controller = new MetreLockController(
      createPort(async () => {
        throw new Error("还没连上后台服务");
      }),
    );

    const result = await controller.fetchStatus();

    expect(result).toEqual({ ok: false, error: "还没连上后台服务" });
  });
});

describe("MetreLockController.unlock", () => {
  it("sends the entered secret under the wire field name and reports a successful unlock", async () => {
    const controller = new MetreLockController(
      createPort(async (method, params) => {
        expect(method).toBe("pinkie.guard.metreUnlock");
        expect(params).toEqual({ [WIRE_SECRET_FIELD]: "right-one" });
        return { ok: true, locked: false, lockedUntil: 0 };
      }),
    );

    const result = await controller.unlock("right-one");

    expect(result).toEqual({ ok: true, locked: false, lockedUntil: 0, code: undefined, error: undefined, remainingAttempts: undefined });
  });

  it("surfaces a wrong-value error with remainingAttempts", async () => {
    const controller = new MetreLockController(
      createPort(async () => ({
        ok: false,
        locked: true,
        lockedUntil: 0,
        error: "开发者密码不正确。",
        remainingAttempts: 3,
      })),
    );

    const result = await controller.unlock("wrong-one");

    expect(result).toEqual({
      ok: false,
      locked: true,
      lockedUntil: 0,
      code: undefined,
      error: "开发者密码不正确。",
      remainingAttempts: 3,
    });
  });

  it("surfaces a COOLDOWN code with the lockedUntil deadline", async () => {
    const controller = new MetreLockController(
      createPort(async () => ({
        ok: false,
        locked: true,
        lockedUntil: 1_700_000_600_000,
        code: "COOLDOWN",
      })),
    );

    const result = await controller.unlock("wrong-one");

    expect(result.code).toBe("COOLDOWN");
    expect(result.lockedUntil).toBe(1_700_000_600_000);
  });

  it("surfaces a NOT_CONFIGURED code", async () => {
    const controller = new MetreLockController(
      createPort(async () => ({ ok: false, locked: true, code: "NOT_CONFIGURED", error: "当前正式版还没有设置开发者密码。" })),
    );

    const result = await controller.unlock("anything");

    expect(result.code).toBe("NOT_CONFIGURED");
    expect(result.error).toBe("当前正式版还没有设置开发者密码。");
  });

  it("treats a rejected RPC as still-locked rather than throwing", async () => {
    const controller = new MetreLockController(
      createPort(async () => {
        throw new Error("验证失败");
      }),
    );

    const result = await controller.unlock("anything");

    expect(result).toEqual({ ok: false, locked: true, lockedUntil: 0, error: "验证失败" });
  });
});

describe("MetreLockController.lock", () => {
  it("re-locks and returns the resulting status", async () => {
    const controller = new MetreLockController(
      createPort(async (method, params) => {
        expect(method).toBe("pinkie.guard.metreLock");
        expect(params).toEqual({});
        return { locked: true, required: true, unlocked: false, lockedUntil: 0, configured: true };
      }),
    );

    const result = await controller.lock();

    expect(result.ok).toBe(true);
    expect(result.status?.locked).toBe(true);
  });

  it("converts a rejected RPC into a failure result instead of throwing", async () => {
    const controller = new MetreLockController(
      createPort(async () => {
        throw new Error("timeout");
      }),
    );

    const result = await controller.lock();

    expect(result).toEqual({ ok: false, error: "timeout" });
  });
});
