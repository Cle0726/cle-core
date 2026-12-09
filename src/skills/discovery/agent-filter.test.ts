// Agent skill filter tests cover per-agent overrides, defaults and limits resolution.
import { describe, expect, it } from "vitest";
import type { OpenClawConfig } from "../../config/types.js";
import {
  resolveEffectiveAgentSkillFilter,
  resolveEffectiveAgentSkillsLimits,
} from "./agent-filter.js";

function makeConfig(agents: unknown): OpenClawConfig {
  return { agents } as unknown as OpenClawConfig;
}

describe("skills/discovery/agent-filter", () => {
  const cfg = makeConfig({
    defaults: { skills: ["shared"] },
    list: [
      { id: "alpha", skills: [" weather "], skillsLimits: { maxSkillsPromptChars: 500 } },
      { id: "beta", skills: [] },
      { id: "gamma" },
    ],
  });

  it("returns undefined without config", () => {
    expect(resolveEffectiveAgentSkillFilter(undefined, "alpha")).toBeUndefined();
  });

  it("prefers the explicit per-agent skills list", () => {
    expect(resolveEffectiveAgentSkillFilter(cfg, "alpha")).toEqual(["weather"]);
  });

  it("keeps an explicit empty per-agent list", () => {
    expect(resolveEffectiveAgentSkillFilter(cfg, "beta")).toStrictEqual([]);
  });

  it("falls back to defaults for agents without skills and unknown agents", () => {
    expect(resolveEffectiveAgentSkillFilter(cfg, "gamma")).toEqual(["shared"]);
    expect(resolveEffectiveAgentSkillFilter(cfg, "missing")).toEqual(["shared"]);
  });

  it("resolves skills limits only for agents that configure them", () => {
    expect(resolveEffectiveAgentSkillsLimits(cfg, "alpha")).toEqual({ maxSkillsPromptChars: 500 });
    expect(resolveEffectiveAgentSkillsLimits(cfg, "gamma")).toBeUndefined();
    expect(resolveEffectiveAgentSkillsLimits(cfg, undefined)).toBeUndefined();
    expect(resolveEffectiveAgentSkillsLimits(undefined, "alpha")).toBeUndefined();
  });

  it("ignores non-numeric maxSkillsPromptChars", () => {
    const bad = makeConfig({
      list: [{ id: "alpha", skillsLimits: { maxSkillsPromptChars: "9" } }],
    });
    expect(resolveEffectiveAgentSkillsLimits(bad, "alpha")).toBeUndefined();
  });
});
