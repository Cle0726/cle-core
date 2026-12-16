/** Tests timeout phase normalization for agent run attribution. */
import { describe, expect, it } from "vitest";
import { normalizeAgentRunTimeoutPhase } from "./run-timeout-attribution.js";

describe("normalizeAgentRunTimeoutPhase", () => {
  it("accepts every known phase", () => {
    for (const phase of ["queue", "preflight", "provider", "post_turn", "gateway_draining"]) {
      expect(normalizeAgentRunTimeoutPhase(phase)).toBe(phase);
    }
  });

  it("trims surrounding whitespace", () => {
    expect(normalizeAgentRunTimeoutPhase("  provider ")).toBe("provider");
  });

  it("rejects unknown, wrong-case and non-string values", () => {
    expect(normalizeAgentRunTimeoutPhase("Queue")).toBeUndefined();
    expect(normalizeAgentRunTimeoutPhase("unknown")).toBeUndefined();
    expect(normalizeAgentRunTimeoutPhase("")).toBeUndefined();
    expect(normalizeAgentRunTimeoutPhase(undefined)).toBeUndefined();
    expect(normalizeAgentRunTimeoutPhase(3)).toBeUndefined();
  });
});
