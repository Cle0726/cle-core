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

  it.each([
    ["Café", "CAFE\u0301"],
    ["Cafe\u0301", "CAFÉ"],
    ["ばん", "は\u3099ん"],
    ["は\u3099ん", "ばん"],
  ])("keeps the ancestor and original label for equivalent spellings: %s / %s", (title, query) => {
    const matching = Object.freeze({ ...child, label: "前缀" + title + "后缀" });
    const roots = buildSessionTree([parent, matching, unrelated]);
    const result = filterSessionTreeByKeyword(roots, "  " + query + "  ");

    expect(flattenSessionTree(result).map((node) => node.session.key)).toEqual([parent.key, matching.key]);
    expect(result[0]!.children[0]!.session.label).toBe(matching.label);
    expect(flattenSessionTree(roots)).toHaveLength(3);
  });

  it.each([
    ["Café", "cafe"],
    ["Cafe\u0301", "cafe"],
    ["ＡＢＣ", "abc"],
  ])("does not strip accents or fold compatibility forms: %s / %s", (title, query) => {
    const roots = buildSessionTree([{ key: "root", label: title }]);
    expect(filterSessionTreeByKeyword(roots, query)).toHaveLength(0);
  });

  it.each([
    ["Café", "CAFE\u0301"],
    ["Cafe\u0301", "CAFÉ"],
  ])("keeps session keys case-insensitive but not canonically interchangeable: %s", (key, other) => {
    const node = buildSessionTree([{ key, label: "项目" }])[0]!;
    expect(sessionMatchesKeyword(node, normalizeSidebarKeyword(key.toUpperCase()))).toBe(true);
    expect(sessionMatchesKeyword(node, normalizeSidebarKeyword(other))).toBe(false);
    expect(filterSessionTreeByKeyword([node], other)).toHaveLength(0);
    expect(node.session.key).toBe(key);
  });
});
