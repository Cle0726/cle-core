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
