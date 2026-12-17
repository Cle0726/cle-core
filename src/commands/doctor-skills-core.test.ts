// Doctor skills core tests cover unavailable-skill selection, summaries, and config disabling.
import { describe, expect, it } from "vitest";
import type { OpenClawConfig } from "../config/types.openclaw.js";
import type { SkillStatusEntry, SkillStatusReport } from "../skills/discovery/status.js";
import {
  collectUnavailableAgentSkills,
  disableUnavailableSkillsInConfig,
  formatMissingSkillSummary,
} from "./doctor-skills-core.js";

function skill(overrides: Partial<SkillStatusEntry> = {}): SkillStatusEntry {
  return {
    name: "demo",
    skillKey: "demo",
    eligible: false,
    disabled: false,
    blockedByAllowlist: false,
    blockedByAgentFilter: false,
    platformIncompatible: false,
    missing: { bins: [], anyBins: [], env: [], config: [], os: [] },
    ...overrides,
  } as unknown as SkillStatusEntry;
}

describe("collectUnavailableAgentSkills", () => {
  it("keeps only ineligible skills that are otherwise allowed", () => {
    const keep = skill({ skillKey: "keep" });
    const report = {
      skills: [
        keep,
        skill({ skillKey: "ok", eligible: true }),
        skill({ skillKey: "off", disabled: true }),
        skill({ skillKey: "allow", blockedByAllowlist: true }),
        skill({ skillKey: "agent", blockedByAgentFilter: true }),
        skill({ skillKey: "os", platformIncompatible: true }),
      ],
    } as unknown as SkillStatusReport;
    expect(collectUnavailableAgentSkills(report)).toEqual([keep]);
  });
});

describe("formatMissingSkillSummary", () => {
  it("joins every missing category in order", () => {
    const entry = skill({
      missing: {
        bins: ["git", "jq"],
        anyBins: ["rg", "grep"],
        env: ["TOKEN"],
        config: ["foo.bar"],
        os: ["darwin"],
      },
    });
    expect(formatMissingSkillSummary(entry)).toBe(
      "bins: git, jq; any bins: rg, grep; env: TOKEN; config: foo.bar; os: darwin",
    );
  });

  it("falls back when nothing is missing", () => {
    expect(formatMissingSkillSummary(skill())).toBe("unknown requirement");
  });
});

describe("disableUnavailableSkillsInConfig", () => {
  it("returns the same config when there is nothing to disable", () => {
    const config = {} as OpenClawConfig;
    expect(disableUnavailableSkillsInConfig(config, [])).toBe(config);
  });

  it("disables skills while preserving existing entry fields and siblings", () => {
    const config = {
      skills: { entries: { a: { enabled: true, env: { X: "1" } }, b: { enabled: true } } },
    } as unknown as OpenClawConfig;
    const next = disableUnavailableSkillsInConfig(config, [
      skill({ skillKey: "a" }),
      skill({ skillKey: "c" }),
    ]);
    expect(next.skills?.entries).toEqual({
      a: { enabled: false, env: { X: "1" } },
      b: { enabled: true },
      c: { enabled: false },
    });
    expect(config.skills?.entries?.a?.enabled).toBe(true);
  });
});
