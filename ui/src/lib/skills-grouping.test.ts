// Control UI tests cover skill grouping by source.
import { describe, expect, it } from "vitest";
import { groupSkills } from "./skills-grouping.ts";

function skill(name: string, source: string, bundled = false) {
  return { name, source, bundled } as never;
}

describe("groupSkills", () => {
  it("returns no groups for an empty list", () => {
    expect(groupSkills([])).toEqual([]);
  });

  it("groups by source in fixed order and omits empty groups", () => {
    const groups = groupSkills([
      skill("e", "openclaw-extra"),
      skill("m", "openclaw-managed"),
      skill("w", "openclaw-workspace"),
    ]);
    expect(groups.map((g) => g.id)).toEqual(["workspace", "installed", "extra"]);
    expect(groups[0]?.label).toBe("Workspace Skills");
  });

  it("puts bundled skills in built-in regardless of source", () => {
    const groups = groupSkills([
      skill("b", "something-else", true),
      skill("c", "openclaw-bundled"),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0]?.id).toBe("built-in");
    expect(groups[0]?.skills).toHaveLength(2);
  });

  it("collects unknown sources into a trailing Other group", () => {
    const groups = groupSkills([skill("x", "mystery"), skill("w", "openclaw-workspace")]);
    expect(groups.map((g) => g.id)).toEqual(["workspace", "other"]);
    expect(groups[1]?.label).toBe("Other Skills");
  });

  it("preserves input order within a group", () => {
    const groups = groupSkills([skill("b", "openclaw-managed"), skill("a", "openclaw-managed")]);
    expect(groups[0]?.skills.map((s) => s.name)).toEqual(["b", "a"]);
  });
});
