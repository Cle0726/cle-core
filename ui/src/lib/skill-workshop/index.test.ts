// Control UI tests cover skill workshop proposal filtering.
import { describe, expect, it } from "vitest";
import { filterSkillWorkshopProposals, type SkillWorkshopProposal } from "./index.ts";

function proposal(over: Partial<SkillWorkshopProposal>): SkillWorkshopProposal {
  return {
    key: "k",
    slug: "slug",
    name: "Name",
    oneLine: "line",
    body: "",
    status: "pending",
    version: 1,
    createdAt: 0,
    recencyGroup: "today",
    ageLabel: "now",
    supportFiles: [],
    isNew: false,
    ...over,
  };
}

describe("filterSkillWorkshopProposals", () => {
  const items = [
    proposal({ key: "a", slug: "deploy-helper", name: "Deploy", status: "pending" }),
    proposal({ key: "b", slug: "lint", name: "Linter", oneLine: "Fix style", status: "applied" }),
    proposal({ key: "c", slug: "old", name: "Old", status: "stale" }),
  ];

  it("returns everything for the all filter and blank query", () => {
    expect(filterSkillWorkshopProposals(items, "all", "  ")).toHaveLength(3);
  });

  it("filters by status", () => {
    expect(filterSkillWorkshopProposals(items, "applied", "").map((p) => p.key)).toEqual(["b"]);
    expect(filterSkillWorkshopProposals(items, "rejected", "")).toEqual([]);
  });

  it("matches query against name, oneLine and slug case-insensitively", () => {
    expect(filterSkillWorkshopProposals(items, "all", "DEPLOY").map((p) => p.key)).toEqual(["a"]);
    expect(filterSkillWorkshopProposals(items, "all", "style").map((p) => p.key)).toEqual(["b"]);
    expect(filterSkillWorkshopProposals(items, "all", "old").map((p) => p.key)).toEqual(["c"]);
  });

  it("combines status and query", () => {
    expect(filterSkillWorkshopProposals(items, "stale", "deploy")).toEqual([]);
  });
});
