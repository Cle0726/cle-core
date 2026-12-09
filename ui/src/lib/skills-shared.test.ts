// Control UI tests cover shared skill classification helpers.
import { describe, expect, it } from "vitest";
import type { SkillStatusEntry } from "../api/types.ts";
import { computeSkillMissing, computeSkillReasons, isSkillAvailable } from "./skills-shared.ts";

function skill(over: Partial<SkillStatusEntry> = {}): SkillStatusEntry {
  return {
    name: "s",
    description: "",
    source: "bundled",
    filePath: "/s",
    baseDir: "/",
    skillKey: "s",
    always: false,
    disabled: false,
    blockedByAllowlist: false,
    eligible: true,
    requirements: { bins: [], env: [], config: [], os: [] },
    missing: { bins: [], env: [], config: [], os: [] },
    ...over,
  } as SkillStatusEntry;
}

describe("computeSkillMissing", () => {
  it("prefixes each missing kind", () => {
    const s = skill({
      missing: { bins: ["git"], env: ["TOKEN"], config: ["a.b"], os: ["linux"] },
    });
    expect(computeSkillMissing(s)).toEqual(["bin:git", "env:TOKEN", "config:a.b", "os:linux"]);
  });
  it("is empty when nothing is missing", () => {
    expect(computeSkillMissing(skill())).toEqual([]);
  });
});

describe("computeSkillReasons", () => {
  it("collects block reasons in order", () => {
    const s = skill({ disabled: true, blockedByAllowlist: true, blockedByAgentFilter: true });
    expect(computeSkillReasons(s)).toEqual([
      "disabled",
      "blocked by allowlist",
      "blocked by agent filter",
    ]);
  });
  it("is empty for a clean skill", () => {
    expect(computeSkillReasons(skill())).toEqual([]);
  });
});

describe("isSkillAvailable", () => {
  it("requires eligibility and no agent filter block", () => {
    expect(isSkillAvailable(skill())).toBe(true);
    expect(isSkillAvailable(skill({ eligible: false }))).toBe(false);
    expect(isSkillAvailable(skill({ blockedByAgentFilter: true }))).toBe(false);
  });
});
