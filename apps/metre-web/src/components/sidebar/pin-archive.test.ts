import { describe, expect, it } from "vitest";
import { groupSidebarSessions } from "./pin-archive.ts";
import { buildSessionTree, flattenSessionTree } from "../../state/session-tree-store.ts";
import type { SessionRow } from "../../transport/rpc-types.ts";
import type { SidebarSessionMeta } from "./pin-archive.ts";

const a: SessionRow = { key: "agent:a:main", label: "会话 A", updatedAt: 300 };
const b: SessionRow = { key: "agent:b:main", label: "会话 B", updatedAt: 200 };
const c: SessionRow = { key: "agent:c:main", label: "会话 C", updatedAt: 100 };

function flatNodes(rows: readonly SessionRow[]) {
  return flattenSessionTree(buildSessionTree(rows));
}

describe("groupSidebarSessions", () => {
  it("puts everything into the active bucket when no meta is pinned/archived", () => {
    const groups = groupSidebarSessions(flatNodes([a, b]), new Map());
    expect(groups.map((g) => g.id)).toEqual(["active"]);
    expect(groups[0]?.nodes.map((n) => n.session.key)).toEqual([a.key, b.key]);
  });

  it("separates pinned sessions into their own leading-eligible group", () => {
    const meta = new Map<string, SidebarSessionMeta>([[a.key, { pinned: true }]]);
    const groups = groupSidebarSessions(flatNodes([a, b]), meta);
    expect(groups.map((g) => g.id)).toEqual(["pinned", "active"]);
    expect(groups[0]?.nodes.map((n) => n.session.key)).toEqual([a.key]);
    expect(groups[1]?.nodes.map((n) => n.session.key)).toEqual([b.key]);
  });

  it("separates archived sessions into their own trailing group", () => {
    const meta = new Map<string, SidebarSessionMeta>([[c.key, { archived: true }]]);
    const groups = groupSidebarSessions(flatNodes([a, b, c]), meta);
    expect(groups.map((g) => g.id)).toEqual(["active", "archived"]);
    expect(groups[1]?.nodes.map((n) => n.session.key)).toEqual([c.key]);
  });

  it("omits the pinned group entirely when nothing is pinned", () => {
    const groups = groupSidebarSessions(flatNodes([a]), new Map());
    expect(groups.some((g) => g.id === "pinned")).toBe(false);
  });

  it("omits the archived group entirely when nothing is archived", () => {
    const groups = groupSidebarSessions(flatNodes([a]), new Map());
    expect(groups.some((g) => g.id === "archived")).toBe(false);
  });

  it("always keeps the active group even when it is empty", () => {
    const meta = new Map<string, SidebarSessionMeta>([[a.key, { pinned: true }]]);
    const groups = groupSidebarSessions(flatNodes([a]), meta);
    const activeGroup = groups.find((g) => g.id === "active");
    expect(activeGroup).toBeDefined();
    expect(activeGroup?.nodes).toEqual([]);
  });

  it("treats archived as taking priority when a row is marked both pinned and archived", () => {
    const meta = new Map<string, SidebarSessionMeta>([[a.key, { pinned: true, archived: true }]]);
    const groups = groupSidebarSessions(flatNodes([a]), meta);
    expect(groups.map((g) => g.id)).toEqual(["active", "archived"]);
    expect(groups.find((g) => g.id === "archived")?.nodes.map((n) => n.session.key)).toEqual([
      a.key,
    ]);
  });

  it("preserves relative input order within each bucket", () => {
    const meta = new Map<string, SidebarSessionMeta>([
      [a.key, { pinned: true }],
      [c.key, { pinned: true }],
    ]);
    const groups = groupSidebarSessions(flatNodes([a, b, c]), meta);
    expect(groups.find((g) => g.id === "pinned")?.nodes.map((n) => n.session.key)).toEqual([
      a.key,
      c.key,
    ]);
  });
});

it.each(["pinned", "archived"] as const)("keeps descendants in the %s root's group", (id) => {
  const child = { key: "child", parentSessionKey: a.key };
  const leaf = { key: "leaf", parentSessionKey: child.key };
  const groups = groupSidebarSessions(
    flatNodes([leaf, child, b, a]),
    new Map([[a.key, { [id]: true }]]),
  );
  expect(groups.find((group) => group.id === id)?.nodes.map((node) => node.session.key))
    .toEqual([a.key, child.key, leaf.key]);
  expect(groups.find((group) => group.id === "active")?.nodes.map((node) => node.session.key))
    .toEqual([b.key]);
});

it("respects a child's own archive action within a pinned branch", () => {
  const child = { key: "child", parentSessionKey: a.key };
  const groups = groupSidebarSessions(flatNodes([a, child]), new Map([
    [a.key, { pinned: true }],
    [child.key, { archived: true }],
  ]));
  expect(groups.find((group) => group.id === "archived")?.nodes[0]?.session.key).toBe(child.key);
});
