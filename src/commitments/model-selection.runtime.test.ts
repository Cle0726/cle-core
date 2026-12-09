// Covers the lazy model-selection seam used by commitment extraction.
import { describe, expect, it, vi } from "vitest";
import type { OpenClawConfig } from "../config/config.js";

const resolveDefaultModelForAgent = vi.hoisted(() => vi.fn());
vi.mock("../agents/model-selection.js", () => ({ resolveDefaultModelForAgent }));

import { resolveCommitmentDefaultModelRef } from "./model-selection.runtime.js";

describe("resolveCommitmentDefaultModelRef", () => {
  it("delegates params to the agent default model resolver", () => {
    resolveDefaultModelForAgent.mockReturnValue({ provider: "anthropic", model: "claude-x" });
    const params = { cfg: {} as OpenClawConfig, agentId: "main" };
    expect(resolveCommitmentDefaultModelRef(params)).toEqual({
      provider: "anthropic",
      model: "claude-x",
    });
    expect(resolveDefaultModelForAgent).toHaveBeenCalledWith(params);
  });

  it("works without an agent id", () => {
    resolveDefaultModelForAgent.mockReturnValue({ provider: "openai", model: "gpt-y" });
    const params = { cfg: {} as OpenClawConfig };
    expect(resolveCommitmentDefaultModelRef(params).model).toBe("gpt-y");
    expect(resolveDefaultModelForAgent).toHaveBeenLastCalledWith(params);
  });
});
