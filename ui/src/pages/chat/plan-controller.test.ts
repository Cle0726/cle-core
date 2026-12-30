/* @vitest-environment jsdom */

// K6-15 plan controller: TDD contract for native plan RPC + gateway event
// orchestration, bridged through window.Pinkie.enginesSync (no new globals).
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createPlanController,
  type PlanControllerOptions,
  type PlanRequest,
} from "./plan-controller.ts";

function makeHarness(overrides: Partial<PlanControllerOptions> = {}) {
  const plan = {
    title: "整理销售数据",
    items: [
      { id: "a", text: "读取订单", status: "completed" },
      { id: "b", text: "画图", status: "in_progress" },
    ],
  };
  const request = vi.fn(async (method: string) => {
    expect(method).toBe("pinkie.plan.get");
    return { plan };
  });
  const options: PlanControllerOptions = {
    getSessionKey: () => "agent:main:main",
    isConnected: () => true,
    request: request as unknown as PlanRequest,
    isHostConnected: () => true,
    ...overrides,
  };
  return { options, request, plan, controller: createPlanController(options) };
}

describe("createPlanController", () => {
  beforeEach(() => {
    document.body.replaceChildren();
  });

  it.each(["before", "after"])(
    "ignores a first visit that settles %s the next visit to the same session",
    async (order) => {
      let key = "a";
      const replies: Array<(reply: unknown) => void> = [];
      const request = vi.fn(
        () =>
          new Promise((resolve) => {
            replies.push(resolve);
          }),
      );
      const { options } = makeHarness({
        getSessionKey: () => key,
        request: request as unknown as PlanRequest,
      });
      const controller = createPlanController(options);
      const first = controller.refresh();
      key = "b";
      controller.handleSessionChange(key);
      key = "a";
      controller.handleSessionChange(key);
      const next = controller.refresh();
      const finishFirst = async () => {
        replies[0]!({ plan: { title: "old", items: [] } });
        await first;
      };
      if (order === "before") {
        await finishFirst();
        void controller.refresh();
        expect(request).toHaveBeenCalledTimes(2);
        expect(controller.getPlan()).toBeNull();
      }
      replies[1]!({ plan: { title: "new", items: [] } });
      await next;
      if (order === "after") {
        await finishFirst();
      }
      expect(controller.getPlan()?.title).toBe("new");
    },
  );
  it("fetches a plan for the current session", async () => {
    const { controller, request } = makeHarness();
    await controller.refresh();
    expect(request).toHaveBeenCalledWith("pinkie.plan.get", { sessionKey: "agent:main:main" });
    expect(controller.getPlan()).not.toBeNull();
  });

  it("does not issue an RPC while disconnected", async () => {
    const { controller, request } = makeHarness({ isConnected: () => false });
    await controller.refresh();
    expect(request).not.toHaveBeenCalled();
  });

  it("does not overwrite a plan with a stale in-flight response after session switch", async () => {
    let resolveFirst: ((value: unknown) => void) | undefined;
    let key = "agent:main:first";
    const request = vi.fn(
      () =>
        new Promise((resolve) => {
          resolveFirst = resolve;
        }),
    );
    const controller = createPlanController({
      getSessionKey: () => key,
      isConnected: () => true,
      request: request as unknown as PlanRequest,
      isHostConnected: () => true,
    });
    void controller.refresh();
    key = "agent:main:second";
    resolveFirst?.({ plan: { title: "old", items: [] } });
    await Promise.resolve();
    expect(controller.getPlan()).toBeNull();
  });

  it("clears the plan when the session key changes", async () => {
    let key = "agent:main:first";
    const { controller } = makeHarness({ getSessionKey: () => key });
    await controller.refresh();
    expect(controller.getPlan()).not.toBeNull();
    key = "agent:main:second";
    controller.handleSessionChange(key);
    expect(controller.getPlan()).toBeNull();
  });

  it("does not queue parallel refreshes for the same session", async () => {
    let resolveRequest: ((value: unknown) => void) | undefined;
    const request = vi.fn(
      () =>
        new Promise((resolve) => {
          resolveRequest = resolve;
        }),
    );
    const controller = createPlanController({
      getSessionKey: () => "agent:main:main",
      isConnected: () => true,
      request: request as unknown as PlanRequest,
      isHostConnected: () => true,
    });
    void controller.refresh();
    void controller.refresh();
    expect(request).toHaveBeenCalledTimes(1);
    resolveRequest?.({ plan: { items: [] } });
    await Promise.resolve();
  });

  it("keeps the previous plan when the RPC fails", async () => {
    const { controller, request } = makeHarness();
    await controller.refresh();
    const before = controller.getPlan();
    request.mockRejectedValueOnce(new Error("no such method"));
    await controller.refresh();
    expect(controller.getPlan()).toBe(before);
  });

  it("ignores plan events for other sessions", async () => {
    const { controller, request } = makeHarness();
    await controller.refresh();
    const before = controller.getPlan();
    controller.handleGatewayEvent({
      event: "chat",
      state: "final",
      sessionKey: "agent:other:main",
    });
    expect(request).toHaveBeenCalledTimes(1);
    expect(controller.getPlan()).toBe(before);
  });

  it("dispose clears state and prevents further refreshes", async () => {
    const { controller, request } = makeHarness();
    controller.dispose();
    await controller.refresh();
    expect(request).not.toHaveBeenCalled();
    expect(controller.getPlan()).toBeNull();
  });

  it("treats bare main and agent:main:main as the same session for RPC and events", async () => {
    let key = "main";
    const { controller, request } = makeHarness({ getSessionKey: () => key });
    await controller.refresh();
    expect(request).toHaveBeenLastCalledWith("pinkie.plan.get", {
      sessionKey: "agent:main:main",
    });
    expect(controller.getPlan()).not.toBeNull();

    // Gateway events carry canonical agent:main:main while UI holds bare main.
    controller.handleGatewayEvent({
      stream: "tool",
      data: { name: "plan_update" },
      sessionKey: "agent:main:main",
    });
    await Promise.resolve();
    expect(request).toHaveBeenCalledTimes(2);

    // Resolving main -> agent:main:main keeps the loaded plan without wiping it.
    key = "agent:main:main";
    controller.handleSessionChange(key);
    expect(controller.getPlan()).not.toBeNull();
  });
});

it("shares only a fresh plan for the exact selected session and clears it on switch", async () => {
  let key = "agent:main:one";
  const { controller, plan } = makeHarness({ getSessionKey: () => key });
  const now = vi.spyOn(Date, "now").mockReturnValue(1000);
  try {
    expect(controller.recentPlan(key)).toBeUndefined();
    const loading = controller.refresh();
    expect(controller.recentPlan(key)).toBeUndefined();
    await loading;
    expect(controller.recentPlan(key)).toEqual(plan);
    expect(controller.recentPlan("agent:main:two")).toBeUndefined();
    now.mockReturnValue(2500);
    expect(controller.recentPlan(key)).toBeUndefined();
    await controller.refresh();
    key = "agent:main:two";
    controller.handleSessionChange(key);
    expect(controller.recentPlan(key)).toBeUndefined();
  } finally {
    now.mockRestore();
    controller.dispose();
  }
});
