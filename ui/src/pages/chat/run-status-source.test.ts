import { describe, expect, it, vi } from "vitest";
import { createRunStatusSource } from "./run-status-source.ts";

describe("run status gateway source", () => {
  it("loads the status and plan for the selected session", async () => {
    const request = vi.fn(async (method: string) =>
      method === "pinkie.run.status"
        ? { active: true, review: { phase: "reviewing" } }
        : { plan: { items: [{ text: "first" }, { text: "second" }] } },
    );
    const source = createRunStatusSource(request);
    const result = await source.refresh("agent:main:main");
    expect(request).toHaveBeenCalledWith("pinkie.run.status", { sessionKey: "agent:main:main" });
    expect(request).toHaveBeenCalledWith("pinkie.plan.get", { sessionKey: "agent:main:main" });
    expect(result?.status?.review?.phase).toBe("reviewing");
    expect(result?.plan?.items).toHaveLength(2);
  });

  it("keeps status when an older gateway lacks the plan method", async () => {
    const source = createRunStatusSource(async (method) => {
      if (method === "pinkie.plan.get") {
        throw new Error("unavailable");
      }
      return { active: true };
    });
    expect(await source.refresh("agent:main:main")).toEqual({
      status: { active: true },
      plan: undefined,
    });
  });

  it("does not publish a result for a request invalidated by a session change", async () => {
    let resolveStatus!: (value: unknown) => void;
    const source = createRunStatusSource(
      () =>
        new Promise((resolve) => {
          resolveStatus = resolve;
        }),
    );
    const pending = source.refresh("agent:main:one");
    source.invalidate();
    resolveStatus({ active: true });
    expect(await pending).toBeNull();
  });
});
