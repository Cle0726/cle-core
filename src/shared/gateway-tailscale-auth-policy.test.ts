import { describe, expect, it } from "vitest";
import {
  formatUnsafeGatewayTailscaleNoAuthMessage,
  isUnsafeGatewayTailscaleNoAuth,
} from "./gateway-tailscale-auth-policy.js";

describe("isUnsafeGatewayTailscaleNoAuth", () => {
  it("flags no-auth with serve or funnel", () => {
    expect(isUnsafeGatewayTailscaleNoAuth({ authMode: "none", tailscaleMode: "serve" })).toBe(true);
    expect(isUnsafeGatewayTailscaleNoAuth({ authMode: "none", tailscaleMode: "funnel" })).toBe(
      true,
    );
  });

  it("allows no-auth when tailscale is off or unset", () => {
    expect(isUnsafeGatewayTailscaleNoAuth({ authMode: "none", tailscaleMode: "off" })).toBe(false);
    expect(isUnsafeGatewayTailscaleNoAuth({ authMode: "none" })).toBe(false);
  });

  it("allows authenticated modes", () => {
    expect(isUnsafeGatewayTailscaleNoAuth({ authMode: "password", tailscaleMode: "funnel" })).toBe(
      false,
    );
    expect(isUnsafeGatewayTailscaleNoAuth({ tailscaleMode: "serve" })).toBe(false);
  });
});

describe("formatUnsafeGatewayTailscaleNoAuthMessage", () => {
  it("uses the funnel-specific message", () => {
    expect(formatUnsafeGatewayTailscaleNoAuthMessage("funnel")).toContain(
      "gateway.tailscale.mode=funnel requires gateway.auth.mode=password",
    );
  });

  it("names the mode for other tailscale modes", () => {
    expect(formatUnsafeGatewayTailscaleNoAuthMessage("serve")).toContain(
      "gateway.tailscale.mode=serve",
    );
  });
});
