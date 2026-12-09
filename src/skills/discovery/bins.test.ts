// Skill bin collection tests cover required, anyBins and install bin merging.
import { describe, expect, it } from "vitest";
import type { SkillEntry } from "../types.js";
import { collectSkillBins } from "./bins.js";

function entry(metadata: unknown): SkillEntry {
  return { metadata } as unknown as SkillEntry;
}

describe("skills/discovery/bins", () => {
  it("returns an empty list when no entries declare bins", () => {
    expect(collectSkillBins([])).toEqual([]);
    expect(collectSkillBins([entry(undefined), entry({})])).toEqual([]);
  });

  it("merges required, anyBins and install bins, trimmed, deduped and sorted", () => {
    const bins = collectSkillBins([
      entry({
        requires: { bins: [" jq ", "git", ""], anyBins: ["rg", "git"] },
        install: [{ bins: ["curl", "  ", " jq"] }, undefined, {}],
      }),
      entry({ requires: { bins: ["awk"] } }),
    ]);
    expect(bins).toEqual(["awk", "curl", "git", "jq", "rg"]);
  });
});
