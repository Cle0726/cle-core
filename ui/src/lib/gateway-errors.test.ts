// Control UI tests cover shared Gateway error helpers.
import { describe, expect, it } from "vitest";
import { GatewayRequestError } from "../api/gateway.ts";
import {
  formatMissingOperatorReadScopeMessage,
  isMissingOperatorReadScopeError,
} from "./gateway-errors.ts";

describe("isMissingOperatorReadScopeError", () => {
  it("returns false for non-GatewayRequestError values", () => {
    expect(isMissingOperatorReadScopeError(new Error("missing scope: operator.read"))).toBe(false);
    expect(isMissingOperatorReadScopeError(null)).toBe(false);
    expect(isMissingOperatorReadScopeError("missing scope: operator.read")).toBe(false);
  });

  it("matches the structured AUTH_UNAUTHORIZED detail code", () => {
    const err = new GatewayRequestError({
      code: "UNAVAILABLE",
      message: "denied",
      details: { code: "AUTH_UNAUTHORIZED" },
    });
    expect(isMissingOperatorReadScopeError(err)).toBe(true);
  });

  it("matches the message fallback when no detail code is present", () => {
    const err = new GatewayRequestError({
      code: "UNAVAILABLE",
      message: "missing scope: operator.read",
    });
    expect(isMissingOperatorReadScopeError(err)).toBe(true);
  });

  it("rejects unrelated gateway errors", () => {
    const err = new GatewayRequestError({ code: "UNAVAILABLE", message: "boom" });
    expect(isMissingOperatorReadScopeError(err)).toBe(false);
  });
});

describe("formatMissingOperatorReadScopeMessage", () => {
  it("embeds the feature name", () => {
    expect(formatMissingOperatorReadScopeMessage("sessions")).toBe(
      "This connection is missing operator.read, so sessions cannot be loaded yet.",
    );
  });
});
