// K6 plan controller: the onChange hook the native plan card repaints from.
import { describe, expect, it, vi } from "vitest";
import { createPlanController, type PlanControllerOptions } from "./plan-controller.ts";

const PLAN = { title: "工作计划", items: [{ id: "a", text: "读取订单", status: "pending" }] };

function setup(overrides: Partial<PlanControllerOptions> = {}) {
  let key = "s1";
  const onChange = vi.fn();
  const request = vi.fn(async () => ({ plan: PLAN }));
  const controller = createPlanController({
    getSessionKey: () => key,
    isConnected: () => true,
    request: request as unknown as PlanControllerOptions["request"],
    legacyActive: () => false,
    onChange,
    ...overrides,
  });
  return { controller, onChange, request, setKey: (next: string) => (key = next) };
}

describe("plan controller onChange", () => {
  it("reports the fetched plan", async () => {
    const { controller, onChange, request } = setup();
    await controller.refresh();

    expect(request).toHaveBeenCalledWith("pinkie.plan.get", { sessionKey: "s1" });
    expect(onChange).toHaveBeenCalledWith(PLAN);
    expect(controller.getPlan()).toBe(PLAN);
  });

  it("fetches again when the plan changes while a fetch is in flight", async () => {
    const replies: Array<(reply: unknown) => void> = [];
    const { controller, onChange } = setup({
      request: (() =>
        new Promise((resolve) => {
          replies.push(resolve);
        })) as unknown as PlanControllerOptions["request"],
    });
    const event = { event: "agent", stream: "tool", data: { name: "plan_update" } };
    controller.handleGatewayEvent({ ...event, data: { ...event.data, phase: "start" } });
    controller.handleGatewayEvent({ ...event, data: { ...event.data, phase: "result" } });
    expect(replies).toHaveLength(1);

    replies[0]!({ plan: null });
    await vi.waitFor(() => expect(replies).toHaveLength(2));
    replies[1]!({ plan: PLAN });
    await vi.waitFor(() => expect(onChange).toHaveBeenLastCalledWith(PLAN));
  });

  it("does not schedule a duplicate fetch when refresh() is called twice while already in flight", async () => {
    const replies: Array<(reply: unknown) => void> = [];
    const { controller, onChange } = setup({
      request: (() =>
        new Promise((resolve) => {
          replies.push(resolve);
        })) as unknown as PlanControllerOptions["request"],
    });
    void controller.refresh();
    void controller.refresh();
    expect(replies).toHaveLength(1);

    replies[0]!({ plan: PLAN });
    await vi.waitFor(() => expect(onChange).toHaveBeenLastCalledWith(PLAN));
    await Promise.resolve();
    expect(replies).toHaveLength(1);
  });

  it("reports the cleared plan on a session switch", async () => {
    const { controller, onChange, setKey } = setup();
    await controller.refresh();
    setKey("s2");
    controller.handleSessionChange("s2");

    expect(onChange).toHaveBeenLastCalledWith(null);
    expect(controller.getPlan()).toBeNull();
  });

  it("stays silent while the legacy injection is loaded or after a stale response", async () => {
    const legacy = setup({ legacyActive: () => true });
    await legacy.controller.refresh();
    expect(legacy.request).not.toHaveBeenCalled();
    expect(legacy.onChange).not.toHaveBeenCalled();

    const stale = setup();
    const pending = stale.controller.refresh();
    stale.setKey("s2");
    await pending;
    expect(stale.onChange).not.toHaveBeenCalled();
  });

  it("does not report after dispose", async () => {
    const { controller, onChange } = setup();
    controller.dispose();
    controller.handleSessionChange("s2");
    await controller.refresh();

    expect(onChange).not.toHaveBeenCalled();
  });
});
