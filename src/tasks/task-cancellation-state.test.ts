// Verifies which task states keep flow cancellation pending.
import { describe, expect, it } from "vitest";
import { SUBAGENT_KILL_TASK_ERROR } from "./detached-task-runtime-contract.js";
import {
  isProvisionalSubagentKillTask,
  isTaskFlowCancellationPending,
} from "./task-cancellation-state.js";

describe("task flow cancellation state", () => {
  it("detects provisional subagent kill tasks", () => {
    expect(
      isProvisionalSubagentKillTask({
        runtime: "subagent",
        status: "cancelled",
        error: SUBAGENT_KILL_TASK_ERROR,
      }),
    ).toBe(true);
    expect(
      isProvisionalSubagentKillTask({
        runtime: "acp",
        status: "cancelled",
        error: SUBAGENT_KILL_TASK_ERROR,
      }),
    ).toBe(false);
    expect(
      isProvisionalSubagentKillTask({ runtime: "subagent", status: "cancelled", error: "other" }),
    ).toBe(false);
  });

  it("treats queued, running and provisional kill tasks as pending", () => {
    expect(isTaskFlowCancellationPending({ runtime: "cli", status: "queued" })).toBe(true);
    expect(isTaskFlowCancellationPending({ runtime: "cli", status: "running" })).toBe(true);
    expect(
      isTaskFlowCancellationPending({
        runtime: "subagent",
        status: "cancelled",
        error: SUBAGENT_KILL_TASK_ERROR,
      }),
    ).toBe(true);
    expect(isTaskFlowCancellationPending({ runtime: "cli", status: "succeeded" })).toBe(false);
  });
});
