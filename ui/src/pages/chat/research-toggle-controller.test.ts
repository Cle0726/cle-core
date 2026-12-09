import { describe, expect, it, vi } from "vitest";
import {
  RESEARCH_ARM_METHOD,
  RESEARCH_STATUS_METHOD,
  RESEARCH_UNAVAILABLE_TOAST,
  ResearchToggleController,
  type ResearchRequest,
} from "./research-toggle-controller.ts";

function setup(handler: (method: string, params: unknown) => Promise<unknown>) {
  const calls: Array<{ method: string; params: unknown }> = [];
  const request = ((method: string, params: unknown) => {
    calls.push({ method, params });
    return handler(method, params);
  }) as ResearchRequest;
  const toast = vi.fn();
  const requestUpdate = vi.fn();
  let connected = true;
  const controller = new ResearchToggleController({
    request: () => (connected ? request : null),
    toast,
    requestUpdate,
  });
  return {
    controller,
    calls,
    toast,
    requestUpdate,
    disconnect: () => {
      connected = false;
    },
  };
}

const flush = () =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });

describe("ResearchToggleController", () => {
  it("arms optimistically, then keeps the gateway's armed flag", async () => {
    let resolveArm!: (value: unknown) => void;
    const { controller, calls } = setup(
      () =>
        new Promise((resolve) => {
          resolveArm = resolve;
        }),
    );
    const pending = controller.toggle("agent:main:s1");
    expect(controller.view("agent:main:s1")).toEqual({ armed: true, busy: true });
    expect(calls).toEqual([
      { method: RESEARCH_ARM_METHOD, params: { sessionKey: "agent:main:s1", on: true } },
    ]);
    resolveArm({ armed: true });
    await expect(pending).resolves.toBe(true);
    expect(controller.view("agent:main:s1")).toEqual({ armed: true, busy: false });
  });

  it("treats a response without armed as off, like !!r.armed", async () => {
    const { controller } = setup(async () => ({}));
    await controller.toggle("s1");
    expect(controller.view("s1").armed).toBe(false);
  });

  it("disarms when clicked while on", async () => {
    const { controller, calls } = setup(async (_method, params) => ({
      armed: (params as { on: boolean }).on,
    }));
    await controller.toggle("s1");
    await controller.toggle("s1");
    expect(calls[1]).toEqual({
      method: RESEARCH_ARM_METHOD,
      params: { sessionKey: "s1", on: false },
    });
    expect(controller.view("s1").armed).toBe(false);
  });

  it("reverts and shows the original toast when arming fails", async () => {
    const { controller, toast } = setup(async () => {
      throw new Error("unknown method");
    });
    await controller.toggle("s1");
    expect(controller.view("s1")).toEqual({ armed: false, busy: false });
    expect(toast).toHaveBeenCalledWith(RESEARCH_UNAVAILABLE_TOAST);
    expect(RESEARCH_UNAVAILABLE_TOAST).toBe("深度研究开关暂时不可用");
  });

  it("ignores clicks while a request is in flight, without a session, or offline", async () => {
    const { controller, calls, disconnect } = setup(() => new Promise(() => {}));
    void controller.toggle("s1");
    await expect(controller.toggle("s1")).resolves.toBeNull();
    await expect(controller.toggle("")).resolves.toBeNull();
    disconnect();
    await expect(controller.toggle("s2")).resolves.toBeNull();
    expect(calls).toHaveLength(1);
  });

  it("syncs status once per session switch", async () => {
    const { controller, calls } = setup(async () => ({ armed: true }));
    controller.syncIfSessionChanged("s1");
    controller.syncIfSessionChanged("s1");
    await flush();
    expect(calls).toEqual([{ method: RESEARCH_STATUS_METHOD, params: { sessionKey: "s1" } }]);
    expect(controller.view("s1").armed).toBe(true);
    controller.syncIfSessionChanged("s2");
    await flush();
    expect(calls).toHaveLength(2);
  });

  it("keeps the remembered state when a status read fails", async () => {
    let fail = false;
    const { controller } = setup(async () => {
      if (fail) {
        throw new Error("offline");
      }
      return { armed: true };
    });
    await controller.toggle("s1");
    fail = true;
    await controller.sync("s1");
    expect(controller.view("s1").armed).toBe(true);
  });

  it("re-reads status after a run only when the switch was on", async () => {
    let armed = true;
    const { controller, calls } = setup(async (method) =>
      method === RESEARCH_ARM_METHOD ? { armed: true } : { armed },
    );
    controller.onRunEnded("s1");
    expect(calls).toHaveLength(0);
    await controller.toggle("s1");
    armed = false;
    controller.onRunEnded("s1");
    await flush();
    expect(calls.at(-1)).toEqual({ method: RESEARCH_STATUS_METHOD, params: { sessionKey: "s1" } });
    expect(controller.view("s1").armed).toBe(false);
  });
});
