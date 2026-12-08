// Tests that every plugin-sdk package facade re-exports an existing src/plugin-sdk module.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const srcDir = path.dirname(fileURLToPath(import.meta.url));
const pkgDir = path.resolve(srcDir, "..");
const FACADE_RE = /^export \* from "(\.\.\/\.\.\/\.\.\/src\/plugin-sdk\/[^"]+)\.js";$/;

const facades = readdirSync(srcDir).filter(
  (name) => name.endsWith(".ts") && !name.endsWith(".test.ts"),
);

function codeLines(file: string): string[] {
  return readFileSync(path.join(srcDir, file), "utf8")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("//"));
}

describe("plugin-sdk package facades", () => {
  it("has at least one facade source file", () => {
    expect(facades.length).toBeGreaterThan(0);
  });

  it.each(facades)("%s is a single export-star re-export", (file) => {
    const lines = codeLines(file);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(FACADE_RE);
  });

  it.each(facades)("%s targets an existing src/plugin-sdk module", (file) => {
    const match = FACADE_RE.exec(codeLines(file)[0] ?? "");
    expect(match).not.toBeNull();
    const target = path.resolve(srcDir, `${match?.[1]}.ts`);
    expect(existsSync(target)).toBe(true);
  });

  it("declares every facade file in package.json exports", () => {
    const pkg = JSON.parse(readFileSync(path.join(pkgDir, "package.json"), "utf8")) as {
      exports: Record<string, { default: string }>;
    };
    const declared = new Set(Object.values(pkg.exports).map((entry) => entry.default));
    for (const file of facades) {
      expect(declared.has(`./src/${file}`)).toBe(true);
    }
  });
});
