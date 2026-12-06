import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const cssPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "./metre-children.css");
const css = readFileSync(cssPath, "utf8");

const expectedSelector =
  'html[data-laolao-mode="metre"] #laolao-session-manager .pinkie-session-branch';

/** Strip comments so contract checks only inspect actual CSS rules. */
const cssWithoutComments = css.replace(/\/\*[\s\S]*?\*\//g, "");

/** Extract `selector { body }` pairs (the file is expected to be flat, no at-rules). */
function parseRules(source: string): { selector: string; body: string }[] {
  const rules: { selector: string; body: string }[] = [];
  const rulePattern = /([^{}]+)\{([^{}]*)\}/g;
  let match: RegExpExecArray | null;
  while ((match = rulePattern.exec(source)) !== null) {
    rules.push({ selector: match[1].trim(), body: match[2].trim() });
  }
  return rules;
}

const rules = parseRules(cssWithoutComments);

describe("metre-children.css contract", () => {
  it("contains no !important overrides", () => {
    expect(css).not.toMatch(/!\s*important/i);
  });

  it("contains no light-dark() color function", () => {
    expect(css).not.toContain("light-dark(");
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
