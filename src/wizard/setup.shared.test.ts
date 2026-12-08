// Setup shared tests cover config merge, quickstart defaults and risk acknowledgement.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createWizardPrompter } from "../../test/helpers/wizard-prompter.js";
import type { OpenClawConfig } from "../config/types.openclaw.js";
import { WizardCancelledError } from "./prompts.js";
import {
  mergeWizardConfigOntoLatest,
  requireRiskAcknowledgement,
  resolveQuickstartGatewayDefaults,
} from "./setup.shared.js";

const cfg = (value: unknown) => value as OpenClawConfig;

describe("mergeWizardConfigOntoLatest", () => {
  it("keeps concurrent edits to keys the wizard did not touch", () => {
    const base = cfg({ gateway: { port: 1000 }, agents: { a: 1 } });
    const next = cfg({ gateway: { port: 2000 }, agents: { a: 1 } });
    const current = cfg({ gateway: { port: 1000 }, agents: { a: 99 }, extra: true });
    expect(mergeWizardConfigOntoLatest(current, base, next)).toEqual({
      gateway: { port: 2000 },
      agents: { a: 99 },
      extra: true,
    });
  });

  it("returns the latest config untouched when the wizard changed nothing", () => {
    const base = cfg({ gateway: { port: 1000 } });
    const current = cfg({ gateway: { port: 3000 } });
    expect(mergeWizardConfigOntoLatest(current, base, structuredClone(base))).toEqual(current);
  });

  it("removes keys the wizard deleted", () => {
    const base = cfg({ a: 1, b: 2 });
    const next = cfg({ a: 1 });
    const current = cfg({ a: 1, b: 2, c: 3 });
    expect(mergeWizardConfigOntoLatest(current, base, next)).toEqual({ a: 1, c: 3 });
  });

  it("clones wizard values instead of aliasing them", () => {
    const base = cfg({});
    const next = cfg({ list: [1, 2] });
    const merged = mergeWizardConfigOntoLatest(cfg({}), base, next) as unknown as {
      list: number[];
    };
    expect(merged.list).toEqual([1, 2]);
    expect(merged.list).not.toBe((next as unknown as { list: number[] }).list);
  });
});

describe("resolveQuickstartGatewayDefaults", () => {
  it("falls back to loopback/off defaults for an empty config", () => {
    const result = resolveQuickstartGatewayDefaults(cfg({}));
    expect(result.hasExisting).toBe(false);
    expect(result.bind).toBe("loopback");
    expect(result.tailscaleMode).toBe("off");
    expect(result.tailscaleResetOnExit).toBe(false);
    expect(typeof result.port).toBe("number");
  });

  it("preserves valid existing gateway settings", () => {
    const result = resolveQuickstartGatewayDefaults(
      cfg({
        gateway: {
          bind: "lan",
          auth: { mode: "password" },
          tailscale: { mode: "serve", resetOnExit: true },
          customBindHost: "10.0.0.5",
        },
      }),
    );
    expect(result.hasExisting).toBe(true);
    expect(result.bind).toBe("lan");
    expect(result.authMode).toBe("password");
    expect(result.tailscaleMode).toBe("serve");
    expect(result.tailscaleResetOnExit).toBe(true);
    expect(result.customBindHost).toBe("10.0.0.5");
  });

  it("rejects unknown bind and tailscale values", () => {
    const result = resolveQuickstartGatewayDefaults(
      cfg({ gateway: { bind: "bogus", tailscale: { mode: "weird" } } }),
    );
    expect(result.bind).toBe("loopback");
    expect(result.tailscaleMode).toBe("off");
  });

  it("infers password auth when only a password is configured", () => {
    const result = resolveQuickstartGatewayDefaults(
      cfg({ gateway: { auth: { password: "pw-for-test" } } }),
    );
    expect(result.hasExisting).toBe(true);
    expect(result.authMode).toBe("password");
  });
});

describe("requireRiskAcknowledgement", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-08T00:00:00.000Z"));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("skips prompting when already acknowledged", async () => {
    const prompter = createWizardPrompter();
    const config = cfg({ wizard: { securityAcknowledgedAt: "2026-01-01T00:00:00.000Z" } });
    const result = await requireRiskAcknowledgement({ opts: {}, prompter, config });
    expect(result).toBe(config);
    expect(prompter.note).not.toHaveBeenCalled();
    expect(prompter.confirm).not.toHaveBeenCalled();
  });

  it("records the timestamp without prompting when acceptRisk is set", async () => {
    const prompter = createWizardPrompter();
    const result = await requireRiskAcknowledgement({
      opts: { acceptRisk: true },
      prompter,
      config: cfg({}),
    });
    expect(result.wizard?.securityAcknowledgedAt).toBe("2026-12-08T00:00:00.000Z");
    expect(prompter.confirm).not.toHaveBeenCalled();
  });

  it("shows the note, asks to confirm and persists acknowledgement", async () => {
    const prompter = createWizardPrompter({ confirm: vi.fn(async () => true) });
    const result = await requireRiskAcknowledgement({ opts: {}, prompter, config: cfg({}) });
    expect(prompter.note).toHaveBeenCalledTimes(1);
    expect(prompter.confirm).toHaveBeenCalledWith(
      expect.objectContaining({ initialValue: true, layout: "vertical" }),
    );
    expect(result.wizard?.securityAcknowledgedAt).toBe("2026-12-08T00:00:00.000Z");
  });

  it("throws WizardCancelledError when the user declines", async () => {
    const prompter = createWizardPrompter({ confirm: vi.fn(async () => false) });
    await expect(
      requireRiskAcknowledgement({ opts: {}, prompter, config: cfg({}) }),
    ).rejects.toBeInstanceOf(WizardCancelledError);
  });
});
