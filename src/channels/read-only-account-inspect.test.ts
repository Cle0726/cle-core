// Read-only account inspection tests cover loaded-plugin vs bundled inspector precedence.
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getLoadedChannelPlugin: vi.fn(),
  getBundledChannelAccountInspector: vi.fn(),
}));
vi.mock("./plugins/registry.js", () => ({ getLoadedChannelPlugin: mocks.getLoadedChannelPlugin }));
vi.mock("./plugins/bundled.js", () => ({
  getBundledChannelAccountInspector: mocks.getBundledChannelAccountInspector,
}));

import { inspectReadOnlyChannelAccount } from "./read-only-account-inspect.js";

const cfg = {} as never;

describe("inspectReadOnlyChannelAccount", () => {
  beforeEach(() => {
    mocks.getLoadedChannelPlugin.mockReset();
    mocks.getBundledChannelAccountInspector.mockReset();
  });

  it("returns null when no inspector is available", async () => {
    mocks.getLoadedChannelPlugin.mockReturnValue(undefined);
    mocks.getBundledChannelAccountInspector.mockReturnValue(undefined);
    await expect(
      inspectReadOnlyChannelAccount({ channelId: "demo" as never, cfg }),
    ).resolves.toBeNull();
  });

  it("prefers the loaded plugin inspector over the bundled one", async () => {
    const loaded = vi.fn().mockReturnValue({ source: "loaded" });
    const bundled = vi.fn().mockReturnValue({ source: "bundled" });
    mocks.getLoadedChannelPlugin.mockReturnValue({ config: { inspectAccount: loaded } });
    mocks.getBundledChannelAccountInspector.mockReturnValue(bundled);
    const result = await inspectReadOnlyChannelAccount({
      channelId: "demo" as never,
      cfg,
      accountId: "a1",
    });
    expect(result).toEqual({ source: "loaded" });
    expect(loaded).toHaveBeenCalledWith(cfg, "a1");
    expect(bundled).not.toHaveBeenCalled();
  });

  it("falls back to the bundled inspector when the plugin has none", async () => {
    const bundled = vi.fn().mockResolvedValue({ source: "bundled" });
    mocks.getLoadedChannelPlugin.mockReturnValue({ config: {} });
    mocks.getBundledChannelAccountInspector.mockReturnValue(bundled);
    await expect(
      inspectReadOnlyChannelAccount({ channelId: "demo" as never, cfg }),
    ).resolves.toEqual({
      source: "bundled",
    });
    expect(bundled).toHaveBeenCalledWith(cfg, undefined);
    expect(mocks.getBundledChannelAccountInspector).toHaveBeenCalledWith("demo");
  });

  it("awaits async inspectors and passes through null", async () => {
    const loaded = vi.fn().mockResolvedValue(null);
    mocks.getLoadedChannelPlugin.mockReturnValue({ config: { inspectAccount: loaded } });
    await expect(
      inspectReadOnlyChannelAccount({ channelId: "demo" as never, cfg, accountId: null }),
    ).resolves.toBeNull();
    expect(loaded).toHaveBeenCalledWith(cfg, null);
  });
});
