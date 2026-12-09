// Flow contribution tests cover deterministic label/value sorting.
import { describe, expect, it } from "vitest";
import { sortFlowContributionsByLabel, type FlowContribution } from "./types.js";

function contribution(id: string, label: string, value: string): FlowContribution {
  return { id, kind: "core", surface: "setup", option: { value, label } };
}

describe("sortFlowContributionsByLabel", () => {
  it("sorts by label", () => {
    const sorted = sortFlowContributionsByLabel([
      contribution("1", "Zeta", "z"),
      contribution("2", "Alpha", "a"),
      contribution("3", "Mid", "m"),
    ]);
    expect(sorted.map((c) => c.id)).toEqual(["2", "3", "1"]);
  });

  it("breaks label ties by value", () => {
    const sorted = sortFlowContributionsByLabel([
      contribution("1", "Same", "b"),
      contribution("2", "Same", "a"),
    ]);
    expect(sorted.map((c) => c.option.value)).toEqual(["a", "b"]);
  });

  it("does not mutate the input array", () => {
    const input = [contribution("1", "B", "b"), contribution("2", "A", "a")];
    const sorted = sortFlowContributionsByLabel(input);
    expect(sorted).not.toBe(input);
    expect(input.map((c) => c.id)).toEqual(["1", "2"]);
  });

  it("returns an empty array for empty input", () => {
    expect(sortFlowContributionsByLabel([])).toEqual([]);
  });
});
