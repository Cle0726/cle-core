// Moonshot wrapper tests cover SiliconFlow thinking-off compat detection and payload rewrite.
import { describe, expect, it, vi } from "vitest";
import {
  createSiliconFlowThinkingWrapper,
  shouldApplySiliconFlowThinkingOffCompat,
} from "./moonshot.js";

describe("shouldApplySiliconFlowThinkingOffCompat", () => {
  it("requires siliconflow, off, and a Pro/ model id", () => {
    const ok = { provider: "siliconflow", modelId: "Pro/x", thinkingLevel: "off" as const };
    expect(shouldApplySiliconFlowThinkingOffCompat(ok)).toBe(true);
    expect(shouldApplySiliconFlowThinkingOffCompat({ ...ok, provider: "other" })).toBe(false);
    expect(shouldApplySiliconFlowThinkingOffCompat({ ...ok, modelId: "x" })).toBe(false);
    expect(shouldApplySiliconFlowThinkingOffCompat({ ...ok, thinkingLevel: undefined })).toBe(
      false,
    );
  });
});

describe("createSiliconFlowThinkingWrapper", () => {
  function run(payload: Record<string, unknown>) {
    const base = vi.fn((_m, _c, opts) => {
      opts?.onPayload?.(payload, _m);
      return undefined as never;
    });
    createSiliconFlowThinkingWrapper(base as never)(
      { id: "m" } as never,
      { messages: [] } as never,
      {},
    );
    return payload;
  }

  it('rewrites thinking "off" to null', () => {
    expect(run({ thinking: "off" })).toEqual({ thinking: null });
  });

  it("leaves other thinking values alone", () => {
    expect(run({ thinking: "on" })).toEqual({ thinking: "on" });
    expect(run({})).toEqual({});
  });
});
