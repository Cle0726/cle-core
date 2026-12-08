// Account inspection tests cover plugin hook vs read-only fallback and source/resolved selection.
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  inspectReadOnly: vi.fn(),
  hasUnavailable: vi.fn(),
  hasResolved: vi.fn(),
  resolveEnabled: vi.fn(),
  resolveConfigured: vi.fn(),
}));

vi.mock("./read-only-account-inspect.js", () => ({
  inspectReadOnlyChannelAccount: mocks.inspectReadOnly,
}));
vi.mock("./account-snapshot-fields.js", () => ({
  hasConfiguredUnavailableCredentialStatus: mocks.hasUnavailable,
  hasResolvedCredentialValue: mocks.hasResolved,
}));
vi.mock("./account-summary.js", () => ({
  resolveChannelAccountEnabled: mocks.resolveEnabled,
  resolveChannelAccountConfigured: mocks.resolveConfigured,
}));

import { inspectChannelAccount, resolveInspectedChannelAccount } from "./account-inspection.js";

const cfg = { id: "cfg" } as never;
const sourceConfig = { id: "source" } as never;

function makePlugin(config: Record<string, unknown> = {}) {
  return { id: "demo", config } as never;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.inspectReadOnly.mockResolvedValue(null);
  mocks.hasUnavailable.mockReturnValue(false);
  mocks.hasResolved.mockReturnValue(true);
  mocks.resolveEnabled.mockReturnValue(true);
  mocks.resolveConfigured.mockResolvedValue(true);
});

describe("inspectChannelAccount", () => {
  it("prefers the plugin inspectAccount hook", async () => {
    const inspectAccount = vi.fn(() => ({ from: "plugin" }));
    const result = await inspectChannelAccount({
      plugin: makePlugin({ inspectAccount }),
      cfg,
      accountId: "a1",
    });
    expect(result).toEqual({ from: "plugin" });
    expect(inspectAccount).toHaveBeenCalledWith(cfg, "a1");
    expect(mocks.inspectReadOnly).not.toHaveBeenCalled();
  });

  it("falls back to read-only inspection when the hook returns nullish", async () => {
    mocks.inspectReadOnly.mockResolvedValue({ from: "readonly" });
    const result = await inspectChannelAccount({
      plugin: makePlugin({ inspectAccount: () => null }),
      cfg,
      accountId: "a1",
    });
    expect(result).toEqual({ from: "readonly" });
    expect(mocks.inspectReadOnly).toHaveBeenCalledWith({
      channelId: "demo",
      cfg,
      accountId: "a1",
    });
  });

  it("falls back when the plugin has no hook", async () => {
    const result = await inspectChannelAccount({ plugin: makePlugin(), cfg, accountId: "a1" });
    expect(result).toBeNull();
    expect(mocks.inspectReadOnly).toHaveBeenCalledTimes(1);
  });
});

describe("resolveInspectedChannelAccount", () => {
  it("uses resolveAccount when inspection yields nothing and derives state from helpers", async () => {
    const resolveAccount = vi.fn(() => ({ id: "resolved" }));
    const result = await resolveInspectedChannelAccount({
      plugin: makePlugin({ resolveAccount }),
      cfg,
      sourceConfig,
      accountId: "a1",
    });
    expect(resolveAccount).toHaveBeenCalledWith(cfg, "a1");
    expect(result).toEqual({ account: { id: "resolved" }, enabled: true, configured: true });
    expect(mocks.resolveConfigured).toHaveBeenCalledWith(
      expect.objectContaining({ readAccountConfiguredField: true, account: { id: "resolved" } }),
    );
  });

  it("prefers enabled/configured reported by the inspection", async () => {
    const inspectAccount = vi.fn(() => ({ enabled: false, configured: false }));
    const result = await resolveInspectedChannelAccount({
      plugin: makePlugin({ inspectAccount, resolveAccount: vi.fn() }),
      cfg,
      sourceConfig,
      accountId: "a1",
    });
    expect(result.enabled).toBe(false);
    expect(result.configured).toBe(false);
    expect(mocks.resolveEnabled).not.toHaveBeenCalled();
    expect(mocks.resolveConfigured).not.toHaveBeenCalled();
  });

  it("keeps the source snapshot when its credential is configured but unavailable", async () => {
    const source = { enabled: true, configured: true, tag: "source" };
    const resolved = { enabled: true, configured: true, tag: "resolved" };
    const inspectAccount = vi.fn((c: unknown) => (c === sourceConfig ? source : resolved));
    mocks.hasUnavailable.mockReturnValue(true);
    mocks.hasResolved.mockReturnValue(false);
    const result = await resolveInspectedChannelAccount({
      plugin: makePlugin({ inspectAccount }),
      cfg,
      sourceConfig,
      accountId: "a1",
    });
    expect(result.account).toBe(source);
  });

  it("keeps the source snapshot when source is configured but resolved is not", async () => {
    const source = { configured: true, tag: "source" };
    const resolved = { configured: false, tag: "resolved" };
    const inspectAccount = vi.fn((c: unknown) => (c === sourceConfig ? source : resolved));
    mocks.hasUnavailable.mockReturnValue(true);
    mocks.hasResolved.mockReturnValue(true);
    const result = await resolveInspectedChannelAccount({
      plugin: makePlugin({ inspectAccount }),
      cfg,
      sourceConfig,
      accountId: "a1",
    });
    expect(result.account).toBe(source);
    expect(result.configured).toBe(true);
  });

  it("keeps the resolved snapshot when source is not marked unavailable", async () => {
    const source = { tag: "source" };
    const resolved = { tag: "resolved", enabled: true, configured: true };
    const inspectAccount = vi.fn((c: unknown) => (c === sourceConfig ? source : resolved));
    mocks.hasUnavailable.mockReturnValue(false);
    const result = await resolveInspectedChannelAccount({
      plugin: makePlugin({ inspectAccount }),
      cfg,
      sourceConfig,
      accountId: "a1",
    });
    expect(result.account).toBe(resolved);
  });
});
