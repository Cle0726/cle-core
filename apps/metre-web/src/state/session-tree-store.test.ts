import { describe, expect, it } from "vitest";
import {
  buildSessionTree,
  filterSessionTree,
  flattenSessionTree,
  inferParentKey,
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
