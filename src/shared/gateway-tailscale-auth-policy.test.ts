// Gateway Tailscale auth policy tests cover unsafe no-auth detection and messages.
import { describe, expect, it } from "vitest";
import {
  formatUnsafeGatewayTailscaleNoAuthMessage,
  isUnsafeGatewayTailscaleNoAuth,
} from "./gateway-tailscale-auth-policy.js";

describe("isUnsafeGatewayTailscaleNoAuth", () => {
  it("flags auth none with serve or funnel", () => {
    expect(isUnsafeGatewayTailscaleNoAuth({ authMode: "none", tailscaleMode: "serve" })).toBe(true);
    expect(isUnsafeGatewayTailscaleNoAuth({ authMode: "none", tailscaleMode: "funnel" })).toBe(
      true,
    );
  });

  it("allows other combinations", () => {
    expect(isUnsafeGatewayTailscaleNoAuth({ authMode: "none", tailscaleMode: "off" })).toBe(false);
    expect(isUnsafeGatewayTailscaleNoAuth({ authMode: "password", tailscaleMode: "funnel" })).toBe(
      false,
    );
    expect(isUnsafeGatewayTailscaleNoAuth({ tailscaleMode: "serve" })).toBe(false);
    expect(isUnsafeGatewayTailscaleNoAuth({})).toBe(false);
  });
});

describe("formatUnsafeGatewayTailscaleNoAuthMessage", () => {
  it("explains the funnel password requirement", () => {
    expect(formatUnsafeGatewayTailscaleNoAuthMessage("funnel")).toContain(
      "gateway.tailscale.mode=funnel requires gateway.auth.mode=password",
    );
  });

  it("names the mode for serve", () => {
    const message = formatUnsafeGatewayTailscaleNoAuthMessage("serve");
    expect(message).toContain("gateway.tailscale.mode=serve");
    expect(message).toContain("trusted-proxy");
  });
});
