/** Tests static model allowlist entry insertion in agent defaults. */
import { describe, expect, it } from "vitest";
import type { OpenClawConfig } from "../config/types.openclaw.js";
import { ensureStaticModelAllowlistEntry } from "./model-allowlist-entry.js";

function modelsOf(cfg: OpenClawConfig) {
  return cfg.agents?.defaults?.models ?? {};
}

describe("ensureStaticModelAllowlistEntry", () => {
  it("returns the same config object for blank model refs", () => {
    const cfg = {} as OpenClawConfig;
    expect(ensureStaticModelAllowlistEntry({ cfg, modelRef: "   " })).toBe(cfg);
    expect(ensureStaticModelAllowlistEntry({ cfg, modelRef: "" })).toBe(cfg);
  });

  it("adds a provider-qualified ref as a single key", () => {
    const out = ensureStaticModelAllowlistEntry({
      cfg: {} as OpenClawConfig,
      modelRef: "openai/gpt-5",
    });
    expect(Object.keys(modelsOf(out))).toEqual(["openai/gpt-5"]);
  });

  it("adds both raw and canonical keys for a bare model using the default provider", () => {
    const out = ensureStaticModelAllowlistEntry({
      cfg: {} as OpenClawConfig,
      modelRef: "gpt-5",
      defaultProvider: "openai",
    });
    expect(Object.keys(modelsOf(out)).toSorted()).toEqual(["gpt-5", "openai/gpt-5"]);
  });

  it("trims the raw ref before using it as a key", () => {
    const out = ensureStaticModelAllowlistEntry({
      cfg: {} as OpenClawConfig,
      modelRef: "  openai/gpt-5  ",
    });
    expect(Object.keys(modelsOf(out))).toContain("openai/gpt-5");
    expect(Object.keys(modelsOf(out))).not.toContain("  openai/gpt-5  ");
  });

  it("preserves existing entries and their params", () => {
    const cfg = {
      agents: {
        defaults: {
          models: { "openai/gpt-5": { alias: "five" }, "other/x": {} },
        },
      },
    } as unknown as OpenClawConfig;
    const out = ensureStaticModelAllowlistEntry({ cfg, modelRef: "openai/gpt-5" });
    expect(modelsOf(out)["openai/gpt-5"]).toEqual({ alias: "five" });
    expect(modelsOf(out)["other/x"]).toEqual({});
  });

  it("does not mutate the input config and keeps sibling defaults", () => {
    const cfg = {
      agents: { defaults: { workspace: "/w" }, list: [{ id: "a" }] },
    } as unknown as OpenClawConfig;
    const snapshot = structuredClone(cfg);
    const out = ensureStaticModelAllowlistEntry({ cfg, modelRef: "openai/gpt-5" });
    expect(cfg).toEqual(snapshot);
    expect(out).not.toBe(cfg);
    expect(out.agents?.defaults?.workspace).toBe("/w");
    expect(out.agents?.list).toEqual([{ id: "a" }]);
  });
});
