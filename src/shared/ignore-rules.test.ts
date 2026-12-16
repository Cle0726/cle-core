// Ignore rule tests cover posix path conversion and nested ignore-file prefixing.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import ignore from "ignore";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { addIgnoreRules, toPosixPath } from "./ignore-rules.js";

let root: string;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "ignore-rules-"));
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

describe("toPosixPath", () => {
  it("leaves posix paths unchanged", () => {
    expect(toPosixPath("a/b/c")).toBe("a/b/c");
  });

  it("joins segments with forward slashes", () => {
    expect(toPosixPath(["a", "b"].join(path.sep))).toBe("a/b");
  });
});

describe("addIgnoreRules", () => {
  it("applies root ignore files, skipping comments and blanks", () => {
    fs.writeFileSync(path.join(root, ".gitignore"), "# comment\n\n*.log\r\nbuild/\n");
    fs.writeFileSync(path.join(root, ".ignore"), "secret.txt\n");
    const ig = ignore();
    addIgnoreRules(ig, root, root);
    expect(ig.ignores("debug.log")).toBe(true);
    expect(ig.ignores("build/out.js")).toBe(true);
    expect(ig.ignores("secret.txt")).toBe(true);
    expect(ig.ignores("keep.ts")).toBe(false);
  });

  it("prefixes nested rules with their directory and strips leading slashes", () => {
    const sub = path.join(root, "pkg");
    fs.mkdirSync(sub);
    fs.writeFileSync(path.join(sub, ".gitignore"), "/dist\n*.tmp\n");
    const ig = ignore();
    addIgnoreRules(ig, sub, root);
    expect(ig.ignores("pkg/dist")).toBe(true);
    expect(ig.ignores("pkg/a.tmp")).toBe(true);
    expect(ig.ignores("dist")).toBe(false);
    expect(ig.ignores("other/a.tmp")).toBe(false);
  });

  it("keeps negation in front of the prefixed pattern", () => {
    const sub = path.join(root, "pkg");
    fs.mkdirSync(sub);
    fs.writeFileSync(path.join(sub, ".fdignore"), "*.log\n!keep.log\n");
    const ig = ignore();
    addIgnoreRules(ig, sub, root);
    expect(ig.ignores("pkg/a.log")).toBe(true);
    expect(ig.ignores("pkg/keep.log")).toBe(false);
  });

  it("is a no-op when no ignore files exist", () => {
    const ig = ignore();
    addIgnoreRules(ig, root, root);
    expect(ig.ignores("anything")).toBe(false);
  });
});
