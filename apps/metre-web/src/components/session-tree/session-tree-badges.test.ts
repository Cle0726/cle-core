import { describe, expect, it } from "vitest";
import type { SessionRow } from "../../transport/rpc-types.js";
import { buildSessionTree } from "../../state/session-tree-store.js";
import { computeSessionTreeBadgeCounts } from "./session-tree-badges.js";

function row(key: string, overrides: Partial<SessionRow> = {}): SessionRow {
  return { key, ...overrides };
}

describe("computeSessionTreeBadgeCounts", () => {
  it("rolls up running counts across a branch (self + descendants)", () => {
    const roots = buildSessionTree([
      row("root", { hasActiveRun: true }),
      row("child", { parentSessionKey: "root", hasActiveRun: true }),
      row("grandchild", { parentSessionKey: "child", hasActiveRun: false }),
    ]);
    const counts = computeSessionTreeBadgeCounts(roots, new Set());
    expect(counts.get("root")?.runningCount).toBe(2);
    expect(counts.get("child")?.runningCount).toBe(1);
    expect(counts.get("grandchild")?.runningCount).toBe(0);
  });

  it("rolls up descendant pending counts transitively, excluding the node itself", () => {
    const roots = buildSessionTree([
      row("root"),
      row("child", { parentSessionKey: "root" }),
      row("grandchild", { parentSessionKey: "child" }),
    ]);
    const counts = computeSessionTreeBadgeCounts(roots, new Set(["grandchild"]));
    expect(counts.get("root")?.pendingDescendantCount).toBe(1);
    expect(counts.get("child")?.pendingDescendantCount).toBe(1);
    expect(counts.get("grandchild")?.pendingDescendantCount).toBe(0);
  });

  it("counts a session's own pending state only toward its ancestors, never toward itself", () => {
    const roots = buildSessionTree([row("root"), row("child", { parentSessionKey: "root" })]);
    const counts = computeSessionTreeBadgeCounts(roots, new Set(["child"]));
    expect(counts.get("root")?.pendingDescendantCount).toBe(1);
    expect(counts.get("child")?.pendingDescendantCount).toBe(0);
  });

  it("does not hang on a malformed tree with a reference cycle", () => {
    const a: { session: SessionRow; children: unknown[]; depth: number } = {
      session: row("a"),
      children: [],
      depth: 0,
    };
    const b = { session: row("b"), children: [a], depth: 1 };
    a.children.push(b);
    const counts = computeSessionTreeBadgeCounts(
      [a as unknown as Parameters<typeof computeSessionTreeBadgeCounts>[0][number]],
      new Set(),
    );
    expect(counts.size).toBeGreaterThan(0);
  });

  it("returns an empty map for an empty tree", () => {
    const counts = computeSessionTreeBadgeCounts([], new Set());
    expect(counts.size).toBe(0);
  });
});

it("counts each running session once even with multiple active run IDs", () => {
  const roots = buildSessionTree([
    row("root", { activeRunIds: [] }),
    row("child", { parentSessionKey: "root", activeRunIds: ["r1", "r2"] }),
  ]);
  const counts = computeSessionTreeBadgeCounts(roots, new Set());
  expect(counts.get("root")?.runningCount).toBe(1);
  expect(counts.get("child")?.runningCount).toBe(1);
});
