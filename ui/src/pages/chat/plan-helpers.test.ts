/* @vitest-environment jsdom */

// K6-15 plan: TDD contract for the pure projection layer migrated from
// ui/injections/laolao-plan.js (super-pinkie main, 152 lines).
import { describe, expect, it } from "vitest";
import {
  isPlanGatewayEvent,
  planCardView,
  planSignature,
  PLANS_DONE_SUFFIX,
  PLAN_DEFAULT_TITLE,
  PLAN_STATUSES,
  type PlanState,
} from "./plan-helpers.ts";

const items = (...statuses: string[]) =>
  statuses.map((status, index) => ({ id: `i${index}`, text: `step ${index}`, status }));

function state(overrides: Partial<PlanState> = {}): PlanState {
  return {
    folded: false,
    userFolded: false,
    painted: false,
    ...overrides,
  };
}

function cardView(...args: Parameters<typeof planCardView>) {
  const view = planCardView(...args);
  if (!view) {
    throw new Error("expected planCardView to return a card");
  }
  return view;
}

describe("planCardView", () => {
  it("renders a running plan with count and per-item status", () => {
    const view = cardView(
      { title: "整理销售数据", items: items("completed", "completed", "in_progress", "pending") },
      state(),
    );
    expect(view.state).toBe("running");
    expect(view.title).toBe("整理销售数据");
    expect(view.count).toBe("2 / 4");
    expect(view.statuses).toEqual(["completed", "completed", "in_progress", "pending"]);
    expect(view.done).toBe(2);
    expect(view.total).toBe(4);
  });

  it("collapses a finished plan and shows the completion line", () => {
    const view = cardView(
      { title: "整理销售数据", items: items("completed", "completed") },
      state(),
    );
    expect(view.state).toBe("done");
    expect(view.title).toBe(`整理销售数据 · 2 ${PLANS_DONE_SUFFIX}`);
    expect(view.count).toBe("");
    expect(view.folded).toBe(true);
  });

  it("uses the fallback title when the plan has no custom title", () => {
    const view = cardView({ items: items("pending") }, state());
    expect(view.title).toBe("这次要做的 1 件事");
  });

  it("uses the default-title sentinel as 'no custom title'", () => {
    const view = cardView({ title: PLAN_DEFAULT_TITLE, items: items("pending") }, state());
    expect(view.title).toBe("这次要做的 1 件事");
  });

  it("respects a user's manual fold choice even when the plan finishes", () => {
    const view = cardView(
      { items: items("completed") },
      state({ folded: false, userFolded: true }),
    );
    expect(view.folded).toBe(false);
  });

  it("returns null for an empty plan", () => {
    expect(planCardView({ items: [] }, state())).toBeNull();
    expect(planCardView({}, state())).toBeNull();
  });

  it("exposes the explanation note and hides it when absent", () => {
    const withNote = planCardView({ items: items("pending"), explanation: "先看订单" }, state());
    expect(withNote?.note).toBe("先看订单");
    expect(withNote?.noteHidden).toBe(false);
    const without = planCardView({ items: items("pending") }, state());
    expect(without?.note).toBe("");
    expect(without?.noteHidden).toBe(true);
  });

  it("normalizes unknown statuses to pending marks", () => {
    const view = cardView({ items: items("unknown") }, state());
    expect(view?.statuses).toEqual(["pending"]);
    expect(view?.marks).toHaveLength(1);
  });
});

describe("PLAN_STATUSES", () => {
  it("covers the three injection statuses", () => {
    expect(PLAN_STATUSES).toEqual(["completed", "in_progress", "pending"]);
  });
});

describe("planSignature", () => {
  it("is stable for identical plans and changes on any relevant field", () => {
    const plan = { title: "t", items: items("pending"), explanation: "e" };
    expect(planSignature(plan)).toBe(planSignature({ ...plan }));
    expect(planSignature(plan)).not.toBe(planSignature({ ...plan, items: items("completed") }));
    expect(planSignature(plan)).not.toBe(planSignature({ ...plan, title: "t2" }));
    expect(planSignature(plan)).not.toBe(planSignature({ ...plan, explanation: "e2" }));
  });
});

describe("isPlanGatewayEvent", () => {
  it("accepts chat final/error/aborted and plan_update tool events", () => {
    expect(isPlanGatewayEvent({ event: "chat", state: "final" })).toBe(true);
    expect(isPlanGatewayEvent({ event: "chat", state: "error" })).toBe(true);
    expect(isPlanGatewayEvent({ event: "chat", state: "aborted" })).toBe(true);
    expect(isPlanGatewayEvent({ stream: "tool", name: "plan_update" })).toBe(true);
    expect(isPlanGatewayEvent({ stream: "tool", toolName: "plan_update" })).toBe(true);
  });

  it("reads the tool name where the gateway puts it, under data", () => {
    const event = { event: "agent", stream: "tool", data: { name: "plan_update", phase: "result" } };
    expect(isPlanGatewayEvent(event)).toBe(true);
    expect(isPlanGatewayEvent({ ...event, event: "session.tool" })).toBe(true);
    expect(isPlanGatewayEvent({ ...event, data: { name: "exec", phase: "result" } })).toBe(false);
  });

  it("rejects unrelated events", () => {
    expect(isPlanGatewayEvent({ event: "chat", state: "delta" })).toBe(false);
    expect(isPlanGatewayEvent({ stream: "tool", name: "read_file" })).toBe(false);
    expect(isPlanGatewayEvent({})).toBe(false);
  });
});

describe("planCardView once the work has stopped", () => {
  it("keeps the step it stopped on without claiming it is still running", () => {
    const view = cardView(
      { items: items("completed", "in_progress", "pending") },
      state({ live: false }),
    );
    expect(view.state).toBe("paused");
    expect(view.count).toBe("停在 1 / 3");
    expect(view.statuses).toEqual(["completed", "paused", "pending"]);
  });

  it("leaves a finished list as done", () => {
    const view = cardView({ items: items("completed", "completed") }, state({ live: false }));
    expect(view.state).toBe("done");
    expect(view.count).toBe("");
  });
});
