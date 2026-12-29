import { expect, it } from "vitest";
import { buildToolDiff, MAX_DIFF_LINES } from "./tool-diff.ts";

it("counts a large replacement without exceeding the JS argument limit", () => {
  const diff = buildToolDiff("edit", { oldText: "old", newText: "x\n".repeat(140_000) });
  expect(diff?.added).toBe(140_000);
  expect(diff?.removed).toBe(1);
  expect(diff?.files[0].lines).toHaveLength(MAX_DIFF_LINES);
  expect(diff?.hidden).toBe(140_001 - MAX_DIFF_LINES);
});
