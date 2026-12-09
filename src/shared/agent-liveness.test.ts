// Agent liveness tests cover blocked/abandoned state detection and wait normalization.
import { describe, expect, it } from "vitest";
import {
  formatAbandonedLivenessError,
  formatBlockedLivenessError,
  isAbandonedLivenessState,
  isBlockedLivenessState,
  normalizeBlockedLivenessWaitStatus,
} from "./agent-liveness.js";

describe("liveness state predicates", () => {
  it("matches case-insensitively with trimming", () => {
    expect(isBlockedLivenessState(" Blocked ")).toBe(true);
    expect(isAbandonedLivenessState("ABANDONED")).toBe(true);
  });

  it("rejects other values and non-strings", () => {
    expect(isBlockedLivenessState("abandoned")).toBe(false);
    expect(isAbandonedLivenessState("blocked")).toBe(false);
    expect(isBlockedLivenessState(undefined)).toBe(false);
    expect(isAbandonedLivenessState(1)).toBe(false);
  });
});

describe("liveness error formatting", () => {
  it("uses the trimmed message when present", () => {
    expect(formatBlockedLivenessError("  stuck  ")).toBe("stuck");
    expect(formatAbandonedLivenessError("gone")).toBe("gone");
  });

  it("falls back to defaults for blank or non-string errors", () => {
    expect(formatBlockedLivenessError("  ")).toBe(
      "Agent run blocked before producing a usable result.",
    );
    expect(formatBlockedLivenessError({})).toBe(
      "Agent run blocked before producing a usable result.",
    );
    expect(formatAbandonedLivenessError(undefined)).toBe(
      "Agent run ended before producing a complete result.",
    );
  });
});

describe("normalizeBlockedLivenessWaitStatus", () => {
  it("preserves status and string error when not blocked", () => {
    expect(
      normalizeBlockedLivenessWaitStatus({ status: "ok", livenessState: "running", error: "e" }),
    ).toEqual({ status: "ok", error: "e" });
    expect(normalizeBlockedLivenessWaitStatus({ status: "timeout", error: 5 })).toEqual({
      status: "timeout",
      error: undefined,
    });
  });

  it("coerces blocked runs to error with a formatted message", () => {
    expect(
      normalizeBlockedLivenessWaitStatus({
        status: "ok",
        livenessState: "blocked",
        error: " why ",
      }),
    ).toEqual({ status: "error", error: "why" });
    expect(
      normalizeBlockedLivenessWaitStatus({ status: "pending", livenessState: "Blocked" }),
    ).toEqual({ status: "error", error: "Agent run blocked before producing a usable result." });
  });
});
