/* @vitest-environment jsdom */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

// Placeholders are muted text too. A field without its own ::placeholder rule
// paints the UA grey (#757575: 4.26:1 on --metre-bg by day, 3.97:1 at night)
// instead of --metre-muted, which the token contract in contrast-contract.test.ts
// already holds at >= 4.5:1 on every surface. So every class that carries a
// placeholder attribute must route its ::placeholder colour through the token.

const componentsDir = join(dirname(fileURLToPath(import.meta.url)), "..", "components");

function componentFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      return componentFiles(full);
    }
    return name.endsWith(".ts") && !name.endsWith(".test.ts") ? [full] : [];
  });
}

/**
 * The ::placeholder selector each field that carries placeholder="…" needs:
 * `.<class>::placeholder`, or `<tag>::placeholder` (under any ancestor, e.g.
 * `.search input::placeholder`) when the field has no class of its own.
 */
function placeholderSelectors(source: string): string[] {
  const selectors: string[] = [];
  for (const tag of source.matchAll(/<(input|textarea)\b[^>]*>/g)) {
    if (!/\splaceholder=/.test(tag[0])) {
      continue;
    }
    const cls = tag[0].match(/\sclass="([a-z0-9_-]+)/i);
    selectors.push(cls ? `\\.${cls[1]}` : `(?:^|[\\s>+~])${tag[1]}`);
  }
  return selectors;
}

// Read the same literal static styles as Lit, without importing a component or
// treating commented-out TypeScript and arbitrary strings as live styles.
function componentSheet(source: string): CSSStyleSheet {
  const file = ts.createSourceFile("field.ts", source, ts.ScriptTarget.Latest);
  const styles: string[] = [];
  for (const component of file.statements.filter(ts.isClassDeclaration)) {
    for (const member of component.members.filter(ts.isPropertyDeclaration)) {
      const value = member.initializer;
      if (
        member.name.getText(file) === "styles" &&
        member.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.StaticKeyword) &&
        value &&
        ts.isTaggedTemplateExpression(value) &&
        value.tag.getText(file) === "css" &&
        ts.isNoSubstitutionTemplateLiteral(value.template)
      ) {
        styles.push(value.template.text);
      }
    }
  }
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(styles.join("\n"));
  return sheet;
}

// Static, top-level rules only. Track color overrides for the same selector;
// this is not a computed-style or contrast check.
function usesMutedPlaceholder(source: string, selector: string): boolean {
  const field = new RegExp(`${selector}::placeholder$`);
  const declarations = new Map<string, CSSStyleDeclaration>();
  for (const rule of Array.from(componentSheet(source).cssRules)) {
    if (!(rule instanceof CSSStyleRule) || !rule.style.color) {
      continue;
    }
    for (const part of rule.selectorText.split(",")) {
      // HTML type names and the pseudo-element ignore case; classes and tokens do not.
      const target = part
        .trim()
        .replace(/(?:(?:^|[\s>+~])(?:input|textarea))?::placeholder$/i, (suffix) =>
          suffix.toLowerCase(),
        );
      if (!field.test(target)) {
        continue;
      }
      if (
        !declarations.get(target)?.getPropertyPriority("color") ||
        rule.style.getPropertyPriority("color")
      ) {
        declarations.set(target, rule.style);
      }
    }
  }
  return (
    declarations.size > 0 &&
    [...declarations.values()].every(({ color }) =>
      /^var\(\s*--metre-muted\s*\)$/.test(color.trim()),
    )
  );
}

const files = componentFiles(componentsDir)
  .map((file) => ({ file: relative(componentsDir, file), source: readFileSync(file, "utf8") }))
  .filter(({ source }) => placeholderSelectors(source).length > 0);

describe("metre-web placeholders use the muted token", () => {
  it("finds the fields it guards", () => {
    expect(files.map(({ file }) => file.replace(/\\/g, "/")).toSorted()).toEqual(
      expect.arrayContaining([
        "approval/metre-approval-modal.ts",
        "approval/metre-lock-gate.ts",
        "sidebar/metre-sidebar-panel.ts",
      ]),
    );
  });

  it.each(files)(
    "$file: every placeholder field has ::placeholder { color: var(--metre-muted) }",
    ({ source }) => {
      for (const selector of placeholderSelectors(source)) {
        expect(usesMutedPlaceholder(source, selector), `${selector}::placeholder`).toBe(true);
      }
    },
  );

  const muted = "color: var(--metre-muted);";
  const valid = `.query::placeholder { ${muted} }`;
  it.each([
    [`.query::PLACEHOLDER { ${muted} }`, true],
    [`${valid} .query::PLACEHOLDER { color: #aaa; }`, false],
    [`.query::placeholder { color: #aaa; } .query::PLACEHOLDER { ${muted} }`, true],
    [`${valid} .Query::PLACEHOLDER { color: #aaa; }`, true],
    [`.query::placeholder { color: var(--METRE-MUTED); }`, false],
    [`/* ${valid} */`, false],
    [`.query::placeholder { /* ${muted} */ }`, false],
    [`.query::placeholder { background-${muted} }`, false],
    [`.query::placeholder { --label-${muted} }`, false],
    [`.query::placeholder { ${muted} color: #aaa; }`, false],
    [`${valid} .query::placeholder { color: #aaa; }`, false],
    [`.query::placeholder { color: #aaa !important; } ${valid}`, false],
    [`.query::placeholder { color : var( --metre-muted ); }`, true],
    [`.query::placeholder { color: #aaa; } ${valid}`, true],
    [`${valid} .query::placeholder { opacity: 1; }`, true],
    [`.query::placeholder, .other::placeholder { ${muted} }`, true],
  ] as const)("checks the declared color in %s", (css, expected) => {
    const source = "class Sample { static styles = css`" + css + "`; }";
    expect(usesMutedPlaceholder(source, "\\.query")).toBe(expected);
  });

  it("ignores stale style definitions in source comments", () => {
    const source = "class Sample { /* static styles = css`" + valid + "`; */ }";
    expect(usesMutedPlaceholder(source, "\\.query")).toBe(false);
  });

  it.each([
    ['<input placeholder="Q">', "input", "INPUT", true],
    ['<textarea placeholder="Q">', "textarea", "TextArea", true],
    ['<input placeholder="Q">', ".search input", ".search INPUT", true],
    ['<input class="query" placeholder="Q">', ".query", ".Query", false],
    ['<input class="input" placeholder="Q">', ".input", ".INPUT", false],
  ] as const)("respects HTML type and class case for %s: %s vs %s", (tag, lower, upper, same) => {
    const fields = placeholderSelectors(tag);
    expect(fields).toHaveLength(1);
    const check = (css: string) =>
      usesMutedPlaceholder("class Sample { static styles = css`" + css + "`; }", fields[0]!);
    const good = `${lower}::placeholder { ${muted} }`;
    const bad = `${upper}::placeholder { color: #aaa; }`;
    expect(check(`${upper}::placeholder { ${muted} }`)).toBe(same);
    expect(check(good + bad.replace("::placeholder", "::PLACEHOLDER"))).toBe(!same);
    expect(check(bad + good)).toBe(true);
  });

  it.each([
    [".search-input", false],
    [".search input", true],
    ["input", true],
  ] as const)("distinguishes bare input from a class in %s::placeholder", (target, expected) => {
    const fields = placeholderSelectors('<input placeholder="Query">');
    const source =
      "class Sample { static styles = css`" + target + "::placeholder { " + muted + " }`; }";
    expect(fields).toHaveLength(1);
    expect(fields.every((field) => usesMutedPlaceholder(source, field))).toBe(expected);
  });
});
