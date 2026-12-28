import { beforeEach, describe, expect, it, vi } from "vitest";

const runs = vi.hoisted(() => ({
  isEmbeddedAgentRunActive: vi.fn(),
  resolveActiveEmbeddedRunHandleSessionId: vi.fn(),
  setActiveEmbeddedRunThinkingLevel: vi.fn(),
}));
vi.mock("../../agents/embedded-agent-runner/runs.js", () => runs);

const { applyPatchedThinkingToActiveRun } = await import("./sessions-live-thinking.js");

const base = {
  sessionKey: "agent:main:main",
  sessionId: "s1",
  level: "high",
  modelPatched: false,
  hasRun: true,
};

describe("applyPatchedThinkingToActiveRun", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    runs.resolveActiveEmbeddedRunHandleSessionId.mockReturnValue("s1");
  });

  it("says nothing when the session is idle", () => {
    runs.isEmbeddedAgentRunActive.mockReturnValue(false);
    expect(applyPatchedThinkingToActiveRun({ ...base, hasRun: false })).toBeUndefined();
    expect(runs.setActiveEmbeddedRunThinkingLevel).not.toHaveBeenCalled();
  });

  it("reports next-step only when the running attempt takes the level", () => {
    runs.setActiveEmbeddedRunThinkingLevel.mockReturnValue(true);
    expect(applyPatchedThinkingToActiveRun(base)).toBe("next-step");
    expect(runs.setActiveEmbeddedRunThinkingLevel).toHaveBeenCalledWith("s1", "high", undefined);
    runs.setActiveEmbeddedRunThinkingLevel.mockReturnValue(false);
    expect(applyPatchedThinkingToActiveRun(base)).toBe("next-turn");
  });

  it("leaves a model change for the next turn", () => {
    expect(applyPatchedThinkingToActiveRun({ ...base, modelPatched: true })).toBe("next-turn");
    expect(runs.setActiveEmbeddedRunThinkingLevel).not.toHaveBeenCalled();
  });
});
