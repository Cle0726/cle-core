import { describe, expect, it } from "vitest";
import type { SessionRow } from "../../transport/rpc-types.js";
import { buildSessionTree } from "../../state/session-tree-store.js";
import { stepSessionTreeFocus } from "./session-tree-keyboard-nav.js";

function row(key: string, overrides: Partial<SessionRow> = {}): SessionRow {
  return { key, ...overrides };
}

describe("stepSessionTreeFocus", () => {
  it("returns null for an empty tree", () => {
    expect(stepSessionTreeFocus([], null, "ArrowDown")).toBeNull();
  });

  it("recovers to the first node when focusedKey is not found", () => {
    const roots = buildSessionTree([row("a"), row("b")]);
    expect(stepSessionTreeFocus(roots, "missing", "ArrowDown")).toBe(roots[0]!.session.key);
  });

  it("ArrowDown steps to the next node in pre-order, descending into children before siblings", () => {
    const roots = buildSessionTree([
      row("root", { updatedAt: 3 }),
      row("child", { parentSessionKey: "root", updatedAt: 2 }),
      row("sibling", { updatedAt: 1 }),
    ]);
    expect(stepSessionTreeFocus(roots, "root", "ArrowDown")).toBe("child");
    expect(stepSessionTreeFocus(roots, "child", "ArrowDown")).toBe("sibling");
  });

  it("ArrowDown stays put at the last node instead of wrapping", () => {
    const roots = buildSessionTree([row("only")]);
    expect(stepSessionTreeFocus(roots, "only", "ArrowDown")).toBe("only");
  });

  it("ArrowUp steps to the previous node and stays put at the first", () => {
    const roots = buildSessionTree([row("a", { updatedAt: 2 }), row("b", { updatedAt: 1 })]);
    expect(stepSessionTreeFocus(roots, "b", "ArrowUp")).toBe("a");
    expect(stepSessionTreeFocus(roots, "a", "ArrowUp")).toBe("a");
  });

  it("ArrowRight moves into the first child, or stays put at a leaf", () => {
    const roots = buildSessionTree([row("root"), row("child", { parentSessionKey: "root" })]);
    expect(stepSessionTreeFocus(roots, "root", "ArrowRight")).toBe("child");
    expect(stepSessionTreeFocus(roots, "child", "ArrowRight")).toBe("child");
  });

  it("ArrowLeft moves to the parent, or stays put at a root", () => {
    const roots = buildSessionTree([row("root"), row("child", { parentSessionKey: "root" })]);
    expect(stepSessionTreeFocus(roots, "child", "ArrowLeft")).toBe("root");
    expect(stepSessionTreeFocus(roots, "root", "ArrowLeft")).toBe("root");
  });
});
