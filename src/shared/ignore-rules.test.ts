import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import ignore from "ignore";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { addIgnoreRules, toPosixPath } from "./ignore-rules.js";

describe("toPosixPath", () => {
  it("converts the platform separator to forward slashes", () => {
    expect(toPosixPath(["a", "b", "c.ts"].join(sep))).toBe("a/b/c.ts");
    expect(toPosixPath("plain")).toBe("plain");
  });
});

describe("addIgnoreRules", () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "ignore-rules-"));
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("applies root ignore files, skipping comments and blank lines", () => {
    writeFileSync(join(root, ".gitignore"), "# comment\n\n*.log\r\n/dist\n");
    const ig = ignore();
    addIgnoreRules(ig, root, root);
    expect(ig.ignores("a.log")).toBe(true);
    expect(ig.ignores("dist")).toBe(true);
    expect(ig.ignores("src/a.ts")).toBe(false);
  });

  it("reads .ignore and .fdignore too", () => {
    writeFileSync(join(root, ".ignore"), "one.txt\n");
    writeFileSync(join(root, ".fdignore"), "two.txt\n");
    const ig = ignore();
    addIgnoreRules(ig, root, root);
    expect(ig.ignores("one.txt")).toBe(true);
    expect(ig.ignores("two.txt")).toBe(true);
  });

  it("prefixes nested rules with the relative directory", () => {
    const nested = join(root, "pkg");
    mkdirSync(nested);
    writeFileSync(join(nested, ".gitignore"), "/build\n*.tmp\n");
    const ig = ignore();
    addIgnoreRules(ig, nested, root);
    expect(ig.ignores("pkg/build")).toBe(true);
    expect(ig.ignores("pkg/x.tmp")).toBe(true);
    expect(ig.ignores("build")).toBe(false);
  });

  it("keeps negation after prefixing", () => {
    const nested = join(root, "pkg");
    mkdirSync(nested);
    writeFileSync(join(nested, ".gitignore"), "*.tmp\n!keep.tmp\n");
    const ig = ignore();
    addIgnoreRules(ig, nested, root);
    expect(ig.ignores("pkg/x.tmp")).toBe(true);
    expect(ig.ignores("pkg/keep.tmp")).toBe(false);
  });

  it("does nothing when no ignore files exist", () => {
    const ig = ignore();
    addIgnoreRules(ig, root, root);
    expect(ig.ignores("anything")).toBe(false);
  });
});
