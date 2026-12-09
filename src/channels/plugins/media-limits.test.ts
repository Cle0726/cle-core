// Media limit tests cover account-scoped channel limits and agent default fallback.
import { describe, expect, it, vi } from "vitest";
import type { OpenClawConfig } from "../../config/types.openclaw.js";
import { resolveChannelMediaMaxBytes } from "./media-limits.js";

const MB = 1024 * 1024;

function cfg(mediaMaxMb?: number): OpenClawConfig {
  return { agents: { defaults: { mediaMaxMb } } } as unknown as OpenClawConfig;
}

describe("resolveChannelMediaMaxBytes", () => {
  it("prefers the channel limit over the agent default", () => {
    expect(
      resolveChannelMediaMaxBytes({
        cfg: cfg(50),
        resolveChannelLimitMb: () => 5,
      }),
    ).toBe(5 * MB);
  });

  it("falls back to the agent default when the channel has no limit", () => {
    expect(
      resolveChannelMediaMaxBytes({
        cfg: cfg(20),
        resolveChannelLimitMb: () => undefined,
      }),
    ).toBe(20 * MB);
  });

  it("treats a zero channel limit as unset", () => {
    expect(
      resolveChannelMediaMaxBytes({
        cfg: cfg(8),
        resolveChannelLimitMb: () => 0,
      }),
    ).toBe(8 * MB);
  });

  it("returns undefined when no limit is configured", () => {
    expect(
      resolveChannelMediaMaxBytes({
        cfg: {} as unknown as OpenClawConfig,
        resolveChannelLimitMb: () => undefined,
      }),
    ).toBeUndefined();
  });

  it("passes the config and a normalized account id to the resolver", () => {
    const resolveChannelLimitMb = vi.fn(() => undefined);
    const config = cfg();
    resolveChannelMediaMaxBytes({ cfg: config, resolveChannelLimitMb, accountId: null });
    expect(resolveChannelLimitMb).toHaveBeenCalledTimes(1);
    const call = resolveChannelLimitMb.mock.calls[0] as unknown as [
      { cfg: OpenClawConfig; accountId: string },
    ];
    expect(call[0].cfg).toBe(config);
    expect(typeof call[0].accountId).toBe("string");
    expect(call[0].accountId.length).toBeGreaterThan(0);
  });
});
