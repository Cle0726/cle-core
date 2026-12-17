import { describe, expect, it, vi } from "vitest";
import { installAgentsBridgeAvailability } from "./availability-boot.ts";

describe("K6/K8-2 agents-bridge availability boot", () => {
  it("stays inert when Pinkie.agentsBridgeAvailability is already owned", () => {
    const legacy = Object.freeze({ legacy: true });
    const target: Record<string, unknown> = {
      Pinkie: { agentsBridgeAvailability: legacy },
    };

    expect(installAgentsBridgeAvailability(target)).toBeNull();
    expect((target.Pinkie as Record<string, unknown>).agentsBridgeAvailability).toBe(legacy);
  });

  it("publishes frozen Pinkie.agentsBridgeAvailability and reads __laolaoSidebar.gwRequest lazily", async () => {
    const target: Record<string, unknown> = {};
    const api = installAgentsBridgeAvailability(target);
    expect(api).not.toBeNull();
    expect(Object.isFrozen(api)).toBe(true);
    expect((target.Pinkie as Record<string, unknown>).agentsBridgeAvailability).toBe(api);

    // Second install is idempotent
    expect(installAgentsBridgeAvailability(target)).toBeNull();

    // Inject sidebar RPC after install -> lazy transport picks it up
    const gwRequest = vi.fn().mockResolvedValue({
      providers: [
        {
          provider: "claude",
          displayName: "CLI Engine",
          binaryName: "cli",
          installed: true,
          loggedIn: true,
          status: "ready",
          checkedAt: 1_700_000_000_000,
        },
      ],
    });
    Reflect.set(target, "__laolaoSidebar", { gwRequest });

    const res = await api!.client.getAvailability({ provider: "claude" });
    expect(gwRequest).toHaveBeenCalledTimes(1);
    expect(res.providers[0]?.status).toBe("ready");
  });
});
