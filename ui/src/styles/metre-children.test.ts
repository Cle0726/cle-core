import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const cssPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "./metre-children.css");
const css = readFileSync(cssPath, "utf8");
const styles = readFileSync(path.resolve(path.dirname(cssPath), "../styles.css"), "utf8");

const expectedSelector =
  'html[data-laolao-mode="metre"] #laolao-session-manager .pinkie-session-branch';

const stripComments = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, "");
const cssWithoutComments = stripComments(css);

/** The entire file is one flat rule, not a rule nested inside another block. */
function parseRules(source: string): { selector: string; body: string }[] {
  const match = /^([^{}]+)\{([^{}]*)\}\s*$/.exec(source);
  return match ? [{ selector: match[1].trim(), body: match[2].trim() }] : [];
}

/** Check the entry's quoted imports without loading any styles. */
function hasDirectImport(source: string): boolean {
  const entry = stripComments(source);
  const imports = [
    ...entry.matchAll(/(?:^|;)\s*@import\s*(["'])([^"']+)\1([^;{}]*)(?=;)/gi),
  ].filter((match) => match[2] === "./styles/metre-children.css");
  return (
    imports.length === 1 &&
    imports[0][3].trim() === "" &&
    !entry.slice(0, imports[0].index).includes("{")
  );
}

const rules = parseRules(cssWithoutComments);

describe("metre-children.css contract", () => {
  it("contains no !important overrides", () => {
    expect(css).not.toMatch(/!\s*important/i);
  });

  it("contains no light-dark() color function", () => {
    expect(css).not.toContain("light-dark(");
  });

  it("wires the child style once, unconditionally and before regular rules", () => {
    expect(hasDirectImport(styles)).toBe(true);
  });

  it("does not accept commented, conditional, duplicate or late imports", () => {
    const line = '@import "./styles/metre-children.css";';
    const other = '@import "./styles/metre-chat.css";';
    expect(hasDirectImport(`${other}\n${line}\n.sample {}`)).toBe(true);
    for (const entry of [
      other,
      `/* ${line} */`,
      '@import "./styles/metre-children.css" print;',
      `${line} ${line}`,
      `other ${line}`,
      `.sample {}\n${line}`,
    ]) {
      expect(hasDirectImport(entry), entry).toBe(false);
    }
  });

  it("does not count an inner rule as an unconditional sidebar rule", () => {
    const row = `${expectedSelector} { margin-inline-start: 14px; }`;
    for (const wrapper of [".narrow", "@MEDIA print", "@scope (.compact)"]) {
      expect(parseRules(`${wrapper} { ${row} }`), wrapper).toHaveLength(0);
    }
  });

  it("declares exactly one rule", () => {
    expect(rules).toHaveLength(1);
  });

  it("uses the exact Metre sidebar selector", () => {
    expect(rules).toHaveLength(1);
    expect(rules[0].selector).toBe(expectedSelector);
  });

  it("sets margin-inline-start to 14px", () => {
    expect(rules).toHaveLength(1);
    const declarations = rules[0].body
      .split(";")
      .map((declaration) => declaration.trim())
      .filter(Boolean);
    expect(declarations).toEqual(["margin-inline-start: 14px"]);
  });

  it("does not target any other laolao mode", () => {
    const modeMatches = cssWithoutComments.match(/data-laolao-mode\s*=\s*"([^"]*)"/g) ?? [];
    expect(modeMatches).toEqual(['data-laolao-mode="metre"']);
  });

  it("contains no other selectors or side-effect rules", () => {
    for (const rule of rules) {
      expect(rule.selector).toBe(expectedSelector);
    }
    expect(cssWithoutComments).not.toMatch(/@(media|supports|layer|container)\b/);
  });
});
