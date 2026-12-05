import { describe, expect, it } from "vitest";
import {
  filterSessionTreeByKeyword,
  normalizeSidebarKeyword,
  sessionMatchesKeyword,
} from "./keyword-filter.ts";
import { buildSessionTree, flattenSessionTree } from "../../state/session-tree-store.ts";
import type { SessionRow } from "../../transport/rpc-types.ts";

const parent: SessionRow = { key: "agent:main:main", label: "重构侧栏", updatedAt: 200 };
const child: SessionRow = {
  key: "agent:main:subagent:zeta",
  label: "写单测",
  parentSessionKey: parent.key,
  updatedAt: 100,
};
const unrelated: SessionRow = { key: "agent:other:main", label: "部署流水线", updatedAt: 50 };

describe("normalizeSidebarKeyword", () => {
  it("trims surrounding whitespace", () => {
    expect(normalizeSidebarKeyword("  重构  ")).toBe("重构");
  });

  it("lower-cases latin script", () => {
    expect(normalizeSidebarKeyword("ZETA")).toBe("zeta");
  });

  it("leaves CJK text unchanged beyond trimming (no case to fold)", () => {
    expect(normalizeSidebarKeyword("侧栏")).toBe("侧栏");
  });
});

describe("sessionMatchesKeyword", () => {
  const node = buildSessionTree([parent])[0]!;

  it("matches on label substring", () => {
    expect(sessionMatchesKeyword(node, "重构")).toBe(true);
  });

  it("matches on session key substring", () => {
    expect(sessionMatchesKeyword(node, "agent:main")).toBe(true);
  });

  it("does not match unrelated text", () => {
    expect(sessionMatchesKeyword(node, "部署")).toBe(false);
  });

  it("treats an empty normalized keyword as matching everything", () => {
    expect(sessionMatchesKeyword(node, "")).toBe(true);
  });
});

describe("filterSessionTreeByKeyword", () => {
  it("returns all roots unchanged for a blank keyword", () => {
    const roots = buildSessionTree([parent, child, unrelated]);
    expect(filterSessionTreeByKeyword(roots, "   ")).toEqual(roots);
  });

  it("keeps a parent whose child matches, even if the parent label doesn't", () => {
    const roots = buildSessionTree([parent, child, unrelated]);
    const filtered = filterSessionTreeByKeyword(roots, "写单测");
    expect(flattenSessionTree(filtered).map((node) => node.session.key)).toEqual([
      parent.key,
      child.key,
    ]);
  });

  it("drops branches that match nothing", () => {
    const roots = buildSessionTree([parent, child, unrelated]);
    const filtered = filterSessionTreeByKeyword(roots, "部署");
    expect(flattenSessionTree(filtered).map((node) => node.session.key)).toEqual([
      unrelated.key,
    ]);
  });

  it("returns an empty list when nothing matches", () => {
    const roots = buildSessionTree([parent, child, unrelated]);
    expect(filterSessionTreeByKeyword(roots, "不存在的关键字")).toEqual([]);
  });

  it("is case-insensitive for latin-script matches", () => {
    const latin: SessionRow = { key: "agent:zeta:main", label: "Zeta Session" };
    const roots = buildSessionTree([latin]);
    const filtered = filterSessionTreeByKeyword(roots, "ZETA");
    expect(flattenSessionTree(filtered).map((node) => node.session.key)).toEqual([latin.key]);
  });
});
