/* @vitest-environment node */

import { describe, expect, it, vi } from "vitest";
import { createDeepThinkArmController } from "./deep-think-arm.ts";

describe("createDeepThinkArmController", () => {
  describe("arm", () => {
    it("arms the given tier for the given session", async () => {
      const request = vi.fn(async () => ({ armed: true }));
      const controller = createDeepThinkArmController({ request });
      const result = await controller.arm("agent:main:one", "boost");
      expect(result).toEqual({ status: "armed" });
      expect(request).toHaveBeenCalledWith("pinkie.deepThink.arm", {
        sessionKey: "agent:main:one",
        tier: "boost",
      });
    });

    it("fails without calling the gateway when sessionKey or tier is missing", async () => {
      const request = vi.fn(async () => ({ armed: true }));
      const controller = createDeepThinkArmController({ request });
      expect(await controller.arm("", "boost")).toEqual({
        status: "failed",
        reason: "没有选中会话或档位",
      });
      expect(await controller.arm("agent:main:one", "")).toEqual({
        status: "failed",
        reason: "没有选中会话或档位",
      });
      expect(request).not.toHaveBeenCalled();
    });

    it("fails when the gateway reports the tier did not mount", async () => {
      const request = vi.fn(async () => ({ armed: false }));
      const controller = createDeepThinkArmController({ request });
      const result = await controller.arm("agent:main:one", "boost");
      expect(result).toEqual({ status: "failed", reason: "思考档位没有挂载成功" });
    });

    it("fails with the thrown error's message when the request rejects", async () => {
      const request = vi.fn(async () => {
        throw new Error("网关超时");
      });
      const controller = createDeepThinkArmController({ request });
      const result = await controller.arm("agent:main:one", "boost");
      expect(result).toEqual({ status: "failed", reason: "网关超时" });
    });

    it("falls back to a generic reason for a non-Error rejection", async () => {
      // Reject directly (not via `throw`) to exercise a non-Error rejection value.
      // oxlint-disable-next-line typescript/prefer-promise-reject-errors -- intentional non-Error rejection to test the fallback reason.
      const request = vi.fn(() => Promise.reject("boom"));
      const controller = createDeepThinkArmController({ request });
      const result = await controller.arm("agent:main:one", "boost");
      expect(result).toEqual({ status: "failed", reason: "思考服务暂时不可用" });
    });

    it("shares one in-flight request across concurrent calls", async () => {
      let resolveRequest: (value: { armed: boolean }) => void = () => {};
      const request = vi.fn(
        () =>
          new Promise<{ armed: boolean }>((resolve) => {
            resolveRequest = resolve;
          }),
      );
      const controller = createDeepThinkArmController({ request });
      const first = controller.arm("agent:main:one", "boost");
      const second = controller.arm("agent:main:one", "boost");
      resolveRequest({ armed: true });
      expect(await first).toEqual({ status: "armed" });
      expect(await second).toEqual({ status: "armed" });
      expect(request).toHaveBeenCalledTimes(1);
    });

    it("allows a new request once the previous arm settles", async () => {
      const request = vi.fn(async () => ({ armed: true }));
      const controller = createDeepThinkArmController({ request });
      await controller.arm("agent:main:one", "boost");
      await controller.arm("agent:main:one", "full");
      expect(request).toHaveBeenCalledTimes(2);
    });
  });

  describe("disarm", () => {
    it("disarms the tier then aborts the chat", async () => {
      const calls: Array<[string, Record<string, unknown>]> = [];
      const request = vi.fn(async (method: string, params: Record<string, unknown>) => {
        calls.push([method, params]);
        return {};
      });
      const controller = createDeepThinkArmController({ request });
      const result = await controller.disarm("agent:main:one");
      expect(result).toEqual({ status: "disarmed" });
      expect(calls).toEqual([
        ["pinkie.deepThink.disarm", { sessionKey: "agent:main:one" }],
        ["chat.abort", { sessionKey: "agent:main:one", preserveSideRuns: false }],
      ]);
    });

    it("fails without calling the gateway when sessionKey is missing", async () => {
      const request = vi.fn(async () => ({}));
      const controller = createDeepThinkArmController({ request });
      const result = await controller.disarm("");
      expect(result).toEqual({ status: "failed", reason: "没有有效会话" });
      expect(request).not.toHaveBeenCalled();
    });

    it("fails without calling chat.abort when disarm itself rejects", async () => {
      const request = vi.fn(async (method: string) => {
        if (method === "pinkie.deepThink.disarm") {
          throw new Error("网关拒绝");
        }
        return {};
      });
      const controller = createDeepThinkArmController({ request });
      const result = await controller.disarm("agent:main:one");
      expect(result).toEqual({ status: "failed", reason: "网关拒绝" });
      expect(request).toHaveBeenCalledTimes(1);
    });

    it("fails when chat.abort rejects and there is no fallback", async () => {
      const request = vi.fn(async (method: string) => {
        if (method === "chat.abort") {
          throw new Error("中止失败");
        }
        return {};
      });
      const controller = createDeepThinkArmController({ request });
      const result = await controller.disarm("agent:main:one");
      expect(result).toEqual({ status: "failed", reason: "中止失败" });
    });

    it("succeeds when chat.abort rejects but the fallback reports it handled the stop", async () => {
      const request = vi.fn(async (method: string) => {
        if (method === "chat.abort") {
          throw new Error("中止失败");
        }
        return {};
      });
      const onAbortFallback = vi.fn(() => true);
      const controller = createDeepThinkArmController({ request, onAbortFallback });
      const result = await controller.disarm("agent:main:one");
      expect(result).toEqual({ status: "disarmed" });
      expect(onAbortFallback).toHaveBeenCalledWith("agent:main:one");
    });

    it("fails when chat.abort rejects and the fallback does not report success", async () => {
      const request = vi.fn(async (method: string) => {
        if (method === "chat.abort") {
          throw new Error("中止失败");
        }
        return {};
      });
      const onAbortFallback = vi.fn(() => false);
      const controller = createDeepThinkArmController({ request, onAbortFallback });
      const result = await controller.disarm("agent:main:one");
      expect(result).toEqual({ status: "failed", reason: "中止失败" });
    });

    it("shares one in-flight disarm across concurrent calls", async () => {
      let resolveDisarm: () => void = () => {};
      const request = vi.fn((method: string) => {
        if (method === "pinkie.deepThink.disarm") {
          return new Promise<void>((resolve) => {
            resolveDisarm = resolve;
          });
        }
        return Promise.resolve({});
      });
      const controller = createDeepThinkArmController({ request });
      const first = controller.disarm("agent:main:one");
      const second = controller.disarm("agent:main:one");
      resolveDisarm();
      expect(await first).toEqual({ status: "disarmed" });
      expect(await second).toEqual({ status: "disarmed" });
      expect(request).toHaveBeenCalledTimes(2);
    });
  });
});
