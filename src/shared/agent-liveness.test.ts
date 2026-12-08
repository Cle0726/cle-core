import { describe, expect, it } from "vitest";
import {
  formatAbandonedLivenessError,
  formatBlockedLivenessError,
  isAbandonedLivenessState,
  isBlockedLivenessState,
  normalizeBlockedLivenessWaitStatus,
} from "./agent-liveness.js";

describe("liveness state predicates", () => {
  it("matches blocked and abandoned case-insensitively with trimming", () => {
    expect(isBlockedLivenessState(" Blocked ")).toBe(true);
    expect(isAbandonedLivenessState("ABANDONED")).toBe(true);
  });

  it("rejects other values and non-strings", () => {
    expect(isBlockedLivenessState("running")).toBe(false);
    expect(isBlockedLivenessState(undefined)).toBe(false);
    expect(isAbandonedLivenessState(42)).toBe(false);
    expect(isAbandonedLivenessState("blocked")).toBe(false);
  });
});

describe("liveness error formatting", () => {
  it("uses the trimmed error when present", () => {
    expect(formatBlockedLivenessError("  stuck  ")).toBe("stuck");
    expect(formatAbandonedLivenessError(" gone ")).toBe("gone");
  });

  it("falls back to default messages", () => {
    expect(formatBlockedLivenessError("   ")).toBe(
      "Agent run blocked before producing a usable result.",
    );
    expect(formatAbandonedLivenessError({})).toBe(
      "Agent run ended before producing a complete result.",
    );
  });
});

describe("normalizeBlockedLivenessWaitStatus", () => {
  it("preserves status when not blocked", () => {
    expect(
      normalizeBlockedLivenessWaitStatus({ status: "ok", livenessState: "running", error: "x" }),
    ).toEqual({ status: "ok", error: "x" });
    expect(normalizeBlockedLivenessWaitStatus({ status: "timeout" })).toEqual({
      status: "timeout",
      error: undefined,
    });
  });

  it("coerces blocked runs to error", () => {
    expect(
      normalizeBlockedLivenessWaitStatus({ status: "pending", livenessState: "blocked" }),
    ).toEqual({
      status: "error",
      error: "Agent run blocked before producing a usable result.",
    });
    expect(
      normalizeBlockedLivenessWaitStatus({
        status: "ok",
        livenessState: "blocked",
        error: "needs approval",
      }),
    ).toEqual({ status: "error", error: "needs approval" });
  });
});
