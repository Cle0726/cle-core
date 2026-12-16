/* @vitest-environment jsdom */
import { describe, expect, it, vi } from "vitest";
import "./metre-lock-gate.ts";
import type { MetreLockGate } from "./metre-lock-gate.ts";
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

  it.each([
    undefined,
    null,
    {},
    { locked: "false" },
    { unlocked: true },
    { ok: false, locked: false },
    { locked: false, unlocked: false },
    { locked: false, unlocked: "yes" },
    { ok: "yes", locked: false },
    [],
  ].map((payload) => [payload]))(
    "keeps an unrecognizable status locked: %s",
    async (payload) => {
      const controller = new MetreLockController(createPort(async () => payload));
      const result = await controller.fetchStatus();
      expect(result).toEqual({
        ok: true,
        status: { locked: true, required: true, unlocked: false, lockedUntil: 0, configured: true },
      });
    },
  );

  it("accepts an explicitly unlocked status", async () => {
    const controller = new MetreLockController(createPort(async () => ({ locked: false, unlocked: true })));
    expect(await controller.fetchStatus()).toMatchObject({ ok: true, status: { locked: false, unlocked: true } });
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

  it.each([
    { ok: true },
    { ok: true, locked: true },
    { ok: true, locked: "false" },
    { ok: true, locked: false, unlocked: false },
    { ok: true, locked: false, unlocked: "true" },
  ])(
    "does not report success without an explicit unlocked state: %s",
    async (payload) => {
      const controller = new MetreLockController(createPort(async () => payload));
      expect(await controller.unlock("anything")).toMatchObject({
        ok: false,
        locked: true,
        error: "解锁状态未确认，请重试",
      });
    },
  );

  it("keeps a failed unlock response locked even when it claims otherwise", async () => {
    const controller = new MetreLockController(createPort(async () => ({ ok: false, locked: false })));
    expect(await controller.unlock("anything")).toMatchObject({ ok: false, locked: true });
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

  it("keeps a malformed lock response locked", async () => {
    const controller = new MetreLockController(createPort(async () => ({ ok: true })));
    expect(await controller.lock()).toMatchObject({ ok: true, status: { locked: true, unlocked: false } });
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

describe("MetreLockController with the real lock gate", () => {
  it.each([
    { ok: true },
    { ok: true, locked: true },
    { ok: true, locked: "false" },
    { ok: true, locked: false, unlocked: false },
    { ok: true, locked: false, unlocked: "true" },
  ])(
    "keeps the gate open and never calls onUnlocked for %s",
    async (payload) => {
      const controller = new MetreLockController(createPort(async () => payload));
      const gate = document.createElement("metre-lock-gate") as MetreLockGate;
      gate.status = { locked: true, required: true, unlocked: false, lockedUntil: 0, configured: true };
      gate.controller = controller;
      gate.onUnlocked = vi.fn();
      document.body.append(gate);
      try {
        await gate.updateComplete;
        const input = gate.shadowRoot!.querySelector<HTMLInputElement>(".lock-gate__input")!;
        input.value = "synthetic";
        input.dispatchEvent(new Event("input"));
        gate.shadowRoot!.querySelector<HTMLFormElement>("form")!.dispatchEvent(
          new Event("submit", { bubbles: true, cancelable: true }),
        );
        await vi.waitFor(() => expect(gate.shadowRoot!.textContent).toContain("解锁状态未确认，请重试"));
        expect(gate.onUnlocked).not.toHaveBeenCalled();
        expect(gate.shadowRoot!.querySelector(".lock-gate__backdrop")).not.toBeNull();
      } finally {
        gate.remove();
      }
    },
  );
});
