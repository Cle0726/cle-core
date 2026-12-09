// Config-writes tests cover the channel config-write policy facade.
import { describe, expect, it } from "vitest";
import type { OpenClawConfig } from "../../config/types.openclaw.js";
import {
  authorizeConfigWrite,
  canBypassConfigWritePolicy,
  formatConfigWriteDeniedMessage,
  resolveChannelConfigWrites,
  resolveConfigWriteTargetFromPath,
  resolveExplicitConfigWriteTarget,
} from "./config-writes.js";
import type { ChannelId } from "./types.core.js";

const ch = (id: string) => id as ChannelId;

function makeCfg(channels: Record<string, unknown>): OpenClawConfig {
  return { channels } as unknown as OpenClawConfig;
}

describe("resolveChannelConfigWrites", () => {
  it("defaults to enabled without channel config or channel id", () => {
    expect(resolveChannelConfigWrites({ cfg: makeCfg({}), channelId: ch("slack") })).toBe(true);
    expect(resolveChannelConfigWrites({ cfg: makeCfg({ slack: {} }) })).toBe(true);
  });

  it("honors channel-level configWrites=false", () => {
    const cfg = makeCfg({ slack: { configWrites: false } });
    expect(resolveChannelConfigWrites({ cfg, channelId: ch("slack") })).toBe(false);
    expect(resolveChannelConfigWrites({ cfg, channelId: ch("discord") })).toBe(true);
  });

  it("lets an account override the channel setting", () => {
    const cfg = makeCfg({
      slack: { configWrites: false, accounts: { work: { configWrites: true } } },
    });
    expect(resolveChannelConfigWrites({ cfg, channelId: ch("slack"), accountId: "work" })).toBe(
      true,
    );
    expect(resolveChannelConfigWrites({ cfg, channelId: ch("slack") })).toBe(false);
  });

  it("ignores non-object channel config", () => {
    expect(
      resolveChannelConfigWrites({ cfg: makeCfg({ slack: false }), channelId: ch("slack") }),
    ).toBe(true);
  });
});

describe("authorizeConfigWrite", () => {
  const cfg = makeCfg({ slack: { configWrites: false } });

  it("allows when bypass is set", () => {
    expect(
      authorizeConfigWrite({
        cfg,
        origin: { channelId: ch("slack") },
        allowBypass: true,
      }),
    ).toEqual({ allowed: true });
  });

  it("denies when the origin channel disables writes", () => {
    const result = authorizeConfigWrite({ cfg, origin: { channelId: ch("slack") } });
    expect(result).toEqual({
      allowed: false,
      reason: "origin-disabled",
      blockedScope: { kind: "origin", scope: { channelId: "slack" } },
    });
  });

  it("denies when the target channel disables writes", () => {
    const result = authorizeConfigWrite({
      cfg,
      origin: { channelId: ch("discord") },
      target: { kind: "channel", scope: { channelId: ch("slack") } },
    });
    expect(result).toMatchObject({ allowed: false, reason: "target-disabled" });
  });

  it("denies ambiguous targets", () => {
    expect(
      authorizeConfigWrite({ cfg: makeCfg({}), target: { kind: "ambiguous", scopes: [] } }),
    ).toEqual({ allowed: false, reason: "ambiguous-target" });
  });

  it("allows global targets and enabled channels", () => {
    expect(authorizeConfigWrite({ cfg, target: { kind: "global" } })).toEqual({ allowed: true });
    expect(
      authorizeConfigWrite({
        cfg,
        origin: { channelId: ch("discord") },
        target: { kind: "channel", scope: { channelId: ch("discord") } },
      }),
    ).toEqual({ allowed: true });
  });
});

describe("resolveExplicitConfigWriteTarget", () => {
  it("returns global without a channel", () => {
    expect(resolveExplicitConfigWriteTarget({})).toEqual({ kind: "global" });
  });

  it("returns channel for missing or default account", () => {
    const expected = { kind: "channel", scope: { channelId: "slack" } };
    expect(resolveExplicitConfigWriteTarget({ channelId: ch("slack") })).toEqual(expected);
    expect(
      resolveExplicitConfigWriteTarget({ channelId: ch("slack"), accountId: "default" }),
    ).toEqual(expected);
  });

  it("returns account for a named account", () => {
    expect(resolveExplicitConfigWriteTarget({ channelId: ch("slack"), accountId: "work" })).toEqual(
      { kind: "account", scope: { channelId: "slack", accountId: "work" } },
    );
  });
});

describe("resolveConfigWriteTargetFromPath", () => {
  it("treats non-channel paths as global", () => {
    expect(resolveConfigWriteTargetFromPath(["gateway", "port"])).toEqual({ kind: "global" });
  });

  it("treats the channels root and unknown channel as ambiguous", () => {
    expect(resolveConfigWriteTargetFromPath(["channels"])).toEqual({
      kind: "ambiguous",
      scopes: [],
    });
    expect(resolveConfigWriteTargetFromPath(["channels", ""])).toEqual({
      kind: "ambiguous",
      scopes: [],
    });
  });

  it("lowercases the channel id and flags a channel root as ambiguous", () => {
    expect(resolveConfigWriteTargetFromPath(["channels", "Slack"])).toEqual({
      kind: "ambiguous",
      scopes: [{ channelId: "slack" }],
    });
  });

  it("resolves channel-level keys", () => {
    expect(resolveConfigWriteTargetFromPath(["channels", "slack", "token"])).toEqual({
      kind: "channel",
      scope: { channelId: "slack" },
    });
  });

  it("flags the accounts collection as ambiguous and resolves account paths", () => {
    expect(resolveConfigWriteTargetFromPath(["channels", "slack", "accounts"])).toEqual({
      kind: "ambiguous",
      scopes: [{ channelId: "slack" }],
    });
    expect(
      resolveConfigWriteTargetFromPath(["channels", "slack", "accounts", "work", "token"]),
    ).toEqual({ kind: "account", scope: { channelId: "slack", accountId: "work" } });
  });
});

describe("canBypassConfigWritePolicy", () => {
  it("requires the webchat channel and operator.admin scope", () => {
    const scopes = ["operator.admin"];
    expect(canBypassConfigWritePolicy({ channel: "webchat", gatewayClientScopes: scopes })).toBe(
      true,
    );
    expect(canBypassConfigWritePolicy({ channel: "WebChat", gatewayClientScopes: scopes })).toBe(
      true,
    );
    expect(canBypassConfigWritePolicy({ channel: "slack", gatewayClientScopes: scopes })).toBe(
      false,
    );
    expect(
      canBypassConfigWritePolicy({ channel: "webchat", gatewayClientScopes: ["operator.read"] }),
    ).toBe(false);
    expect(canBypassConfigWritePolicy({ channel: "webchat", gatewayClientScopes: null })).toBe(
      false,
    );
  });
});

describe("formatConfigWriteDeniedMessage", () => {
  it("explains ambiguous targets", () => {
    const msg = formatConfigWriteDeniedMessage({
      result: { allowed: false, reason: "ambiguous-target" },
    });
    expect(msg).toContain("cannot replace channels");
  });

  it("names the blocked channel and account in the hint", () => {
    const msg = formatConfigWriteDeniedMessage({
      result: {
        allowed: false,
        reason: "target-disabled",
        blockedScope: { kind: "target", scope: { channelId: ch("slack"), accountId: "work" } },
      },
    });
    expect(msg).toContain("disabled for slack");
    expect(msg).toContain("channels.slack.accounts.work.configWrites=true");
  });

  it("falls back to the fallback channel, then a generic hint", () => {
    const result = { allowed: false, reason: "origin-disabled" } as const;
    expect(formatConfigWriteDeniedMessage({ result, fallbackChannelId: ch("discord") })).toContain(
      "channels.discord.configWrites=true",
    );
    const generic = formatConfigWriteDeniedMessage({ result });
    expect(generic).toContain("disabled for this channel");
    expect(generic).toContain("channels.<channel>.configWrites=true");
  });
});
