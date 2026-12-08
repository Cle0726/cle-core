import { describe, expect, it } from "vitest";
import {
  normalizePluginGatewayMethodScope,
  resolveReservedGatewayMethodScope,
} from "./gateway-method-policy.js";

describe("resolveReservedGatewayMethodScope", () => {
  it("returns operator.admin for reserved prefixes", () => {
    for (const method of ["exec.approvals.list", "config.get", "wizard.start", "update.run"]) {
      expect(resolveReservedGatewayMethodScope(method)).toBe("operator.admin");
    }
  });

  it("returns undefined for other methods", () => {
    expect(resolveReservedGatewayMethodScope("chat.send")).toBeUndefined();
    expect(resolveReservedGatewayMethodScope("configure")).toBeUndefined();
  });
});

describe("normalizePluginGatewayMethodScope", () => {
  it("keeps scopes for non-reserved methods", () => {
    expect(normalizePluginGatewayMethodScope("chat.send", "operator.read")).toEqual({
      scope: "operator.read",
      coercedToReservedAdmin: false,
    });
  });

  it("coerces mismatched scopes on reserved methods", () => {
    expect(normalizePluginGatewayMethodScope("config.set", "operator.read")).toEqual({
      scope: "operator.admin",
      coercedToReservedAdmin: true,
    });
  });

  it("does not coerce matching or missing scopes", () => {
    expect(normalizePluginGatewayMethodScope("config.set", "operator.admin")).toEqual({
      scope: "operator.admin",
      coercedToReservedAdmin: false,
    });
    expect(normalizePluginGatewayMethodScope("config.set", undefined)).toEqual({
      scope: undefined,
      coercedToReservedAdmin: false,
    });
  });
});
