// Control UI tests cover gateway method advertisement checks.
import { describe, expect, it } from "vitest";
import { isGatewayMethodAdvertised } from "./gateway-methods.ts";

describe("isGatewayMethodAdvertised", () => {
  it("returns null when hello or the methods list is missing", () => {
    expect(isGatewayMethodAdvertised({}, "chat.send")).toBeNull();
    expect(isGatewayMethodAdvertised({ hello: null }, "chat.send")).toBeNull();
    expect(isGatewayMethodAdvertised({ hello: {} }, "chat.send")).toBeNull();
    expect(isGatewayMethodAdvertised({ hello: { features: null } }, "chat.send")).toBeNull();
    expect(isGatewayMethodAdvertised({ hello: { features: {} } }, "chat.send")).toBeNull();
  });

  it("returns true when the method is advertised", () => {
    const host = { hello: { features: { methods: ["chat.send", "sessions.list"] } } };
    expect(isGatewayMethodAdvertised(host, "chat.send")).toBe(true);
  });

  it("returns false when the list exists but lacks the method", () => {
    const host = { hello: { features: { methods: ["sessions.list"] } } };
    expect(isGatewayMethodAdvertised(host, "chat.send")).toBe(false);
    expect(isGatewayMethodAdvertised({ hello: { features: { methods: [] } } }, "x")).toBe(false);
  });
});
