import { describe, expect, it } from "vitest";
import {
  buildSessionTree,
  filterSessionTree,
  flattenSessionTree,
  inferParentKey,
  resolveSessionLabel,
} from "./session-tree-store.ts";
import type { SessionRow } from "../transport/rpc-types.ts";

const parent: SessionRow = { key: "agent:main:main", label: "主会话", updatedAt: 200 };
const child: SessionRow = {
  key: "agent:main:subagent:zeta",
  label: "子会话",
  parentSessionKey: parent.key,
  updatedAt: 100,
};
const running: SessionRow = { key: "agent:main:cron:daily", label: "在跑", hasActiveRun: true };

describe("session tree projection", () => {
  it("uses each key once and orders siblings by their most recent update", () => {
    const newer = { ...child, key: "newer", updatedAt: 150 };
    const tree = buildSessionTree([parent, child, newer, { ...child, updatedAt: 50 }]);
    expect(tree[0]?.children.map((node) => node.session)).toEqual([newer, child]);
  });

  it("keeps cyclic sessions and their running child reachable exactly once", () => {
    const tree = buildSessionTree([
      { key: "leaf", parentSessionKey: "a", hasActiveRun: true },
      { key: "a", parentSessionKey: "b" },
      { key: "b", spawnedBy: "a" },
    ]);
    expect(flattenSessionTree(tree).map((node) => node.session.key).toSorted()).toEqual(["a", "b", "leaf"]);
    expect(flattenSessionTree(filterSessionTree(tree, "running")).at(-1)?.session.key).toBe("leaf");
  });

  it("nests subagents under their parent session", () => {
    const roots = buildSessionTree([parent, child]);
    expect(roots).toHaveLength(1);
    expect(roots[0]?.session.key).toBe(parent.key);
    expect(roots[0]?.children.map((node) => node.session.key)).toEqual([child.key]);
    expect(roots[0]?.children[0]?.depth).toBe(1);
  });

  it("infers parent from nested subagent key shape", () => {
    expect(inferParentKey({ key: "agent:main:main:subagent:child" })).toBe("agent:main:main");
    expect(inferParentKey({ key: "agent:main:main" })).toBeNull();
  });

  it("ignores malformed rows", () => {
    const roots = buildSessionTree([parent, { nope: true }, child]);
    expect(flattenSessionTree(roots)).toHaveLength(2);
  });

  it("filters by running state while keeping ancestors", () => {
    const roots = buildSessionTree([parent, child, running]);
    const filtered = filterSessionTree(roots, "running");
    expect(flattenSessionTree(filtered).map((node) => node.session.key)).toEqual([running.key]);
  });

  it("flattens in parent-before-child order", () => {
    const roots = buildSessionTree([parent, child, running]);
    expect(flattenSessionTree(roots).map((node) => node.session.key)).toEqual([
      parent.key,
      child.key,
      running.key,
    ]);
  });
});

it("keeps the ancestor path of a child running by active IDs alone", () => {
  const roots = buildSessionTree([parent, { ...child, activeRunIds: ["r1"] }]);
  expect(flattenSessionTree(filterSessionTree(roots, "running")).map((n) => n.session.key))
    .toEqual([parent.key, child.key]);
});

it("excludes active IDs from waiting even with a stale inactive flag", () => {
  const roots = buildSessionTree([
    { key: "active", label: "等待", hasActiveRun: false, activeRunIds: ["r"] },
    { key: "idle", label: "等待", activeRunIds: [] },
  ]);
  expect(filterSessionTree(roots, "waiting").map((n) => n.session.key)).toEqual(["idle"]);
});

it("keeps sessions with malformed labels searchable without treating them as status labels", () => {
  const roots = buildSessionTree([{ key: "s1", label: 42 }, { key: "s2", label: "未读" }]);
  expect(filterSessionTree(roots, "unread").map((node) => node.session.key)).toEqual(["s2"]);
  expect(roots[0]?.session.label).toBeUndefined();
  expect(roots).toHaveLength(2);
});

it("uses the key for a malformed title even before building the tree", () => {
  const rows = JSON.parse('[{"key":"s1","label":{"text":"bad"}}]');
  expect(resolveSessionLabel(rows, "s1")).toBe("s1");
});
