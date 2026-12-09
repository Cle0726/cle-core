// Account summary tests cover snapshot building and enabled/configured resolution.
import { describe, expect, it, vi } from "vitest";
import {
  buildChannelAccountSnapshot,
  formatChannelAllowFrom,
  resolveChannelAccountConfigured,
  resolveChannelAccountEnabled,
} from "./account-summary.js";

const cfg = {} as never;
function plugin(config: Record<string, unknown> = {}) {
  return { config } as never;
}

describe("buildChannelAccountSnapshot", () => {
  it("layers describeAccount output and forces accountId", () => {
    const describeAccount = vi.fn(() => ({ name: "Bot", accountId: "ignored" }));
    const snapshot = buildChannelAccountSnapshot({
      plugin: plugin({ describeAccount }),
      account: { token: "secret" },
      cfg,
      accountId: "acct",
      enabled: true,
      configured: false,
    });
    expect(snapshot).toMatchObject({
      enabled: true,
      configured: false,
      name: "Bot",
      accountId: "acct",
    });
    expect(JSON.stringify(snapshot)).not.toContain("secret");
  });

  it("works without describeAccount", () => {
    const snapshot = buildChannelAccountSnapshot({
      plugin: plugin(),
      account: {},
      cfg,
      accountId: "a",
      enabled: false,
      configured: true,
    });
    expect(snapshot).toMatchObject({ enabled: false, configured: true, accountId: "a" });
  });
});

describe("formatChannelAllowFrom", () => {
  it("uses the plugin formatter when present", () => {
    const formatAllowFrom = vi.fn(() => ["fmt"]);
    expect(
      formatChannelAllowFrom({ plugin: plugin({ formatAllowFrom }), cfg, allowFrom: ["a"] }),
    ).toEqual(["fmt"]);
    expect(formatAllowFrom).toHaveBeenCalledWith({ cfg, accountId: undefined, allowFrom: ["a"] });
  });

  it("falls back to normalized entries", () => {
    expect(formatChannelAllowFrom({ plugin: plugin(), cfg, allowFrom: [" a ", 2] })).toEqual([
      "a",
      "2",
    ]);
  });
});

describe("resolveChannelAccountEnabled", () => {
  it("prefers the plugin isEnabled hook", () => {
    const isEnabled = vi.fn(() => false);
    expect(resolveChannelAccountEnabled({ plugin: plugin({ isEnabled }), account: {}, cfg })).toBe(
      false,
    );
  });

  it.each([
    [{ enabled: false }, false],
    [{ enabled: true }, true],
    [{}, true],
    ["str", true],
  ])("defaults from account.enabled %j", (account, expected) => {
    expect(resolveChannelAccountEnabled({ plugin: plugin(), account, cfg })).toBe(expected);
  });
});

describe("resolveChannelAccountConfigured", () => {
  it("prefers the plugin isConfigured hook", async () => {
    const isConfigured = vi.fn(async () => false);
    await expect(
      resolveChannelAccountConfigured({ plugin: plugin({ isConfigured }), account: {}, cfg }),
    ).resolves.toBe(false);
  });

  it("reads the configured marker only when asked", async () => {
    const account = { configured: false };
    await expect(resolveChannelAccountConfigured({ plugin: plugin(), account, cfg })).resolves.toBe(
      true,
    );
    await expect(
      resolveChannelAccountConfigured({
        plugin: plugin(),
        account,
        cfg,
        readAccountConfiguredField: true,
      }),
    ).resolves.toBe(false);
  });
});
