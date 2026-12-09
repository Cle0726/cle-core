// Gateway method policy tests cover reserved admin scope resolution and coercion.
import { describe, expect, it } from "vitest";
import {
  normalizePluginGatewayMethodScope,
  resolveReservedGatewayMethodScope,
} from "./gateway-method-policy.js";

describe("resolveReservedGatewayMethodScope", () => {
  it.each(["exec.approvals.list", "config.get", "wizard.start", "update.run"])(
    "reserves %s for operator.admin",
    (method) => {
      expect(resolveReservedGatewayMethodScope(method)).toBe("operator.admin");
    },
  );

  it.each(["chat.send", "exec.run", "configuration.get", "myconfig.get", ""])(
    "does not reserve %j",
    (method) => {
      expect(resolveReservedGatewayMethodScope(method)).toBeUndefined();
    },
  );
});

describe("normalizePluginGatewayMethodScope", () => {
  it("coerces a weaker declared scope on reserved methods", () => {
    expect(normalizePluginGatewayMethodScope("config.set", "operator.read")).toEqual({
      scope: "operator.admin",
      coercedToReservedAdmin: true,
    });
  });

  it("keeps an already-admin scope without flagging coercion", () => {
    expect(normalizePluginGatewayMethodScope("config.set", "operator.admin")).toEqual({
      scope: "operator.admin",
      coercedToReservedAdmin: false,
    });
  });

  it("does not invent a scope when none was declared", () => {
    expect(normalizePluginGatewayMethodScope("config.set", undefined)).toEqual({
      scope: undefined,
      coercedToReservedAdmin: false,
    });
  });

  it("passes through scopes for non-reserved methods", () => {
    expect(normalizePluginGatewayMethodScope("chat.send", "operator.read")).toEqual({
      scope: "operator.read",
      coercedToReservedAdmin: false,
    });
  });
});
