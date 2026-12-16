// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const surfaces = [
  ".metre-surface-timeline-card",
  ".metre-surface-composer-box",
  ".metre-surface-offline-banner",
  ".metre-surface-pin-bar",
];

// K8-3 §3.1: inspect standard declarations in a detached sheet, not computed
// styles. No component, theme, media query or custom property is evaluated.
function parse(css: string): CSSRuleList {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(css);
  return sheet.cssRules;
}

function effects(rules: CSSRuleList, selector: string, inherited = false): string[] {
  const found: string[] = [];
  for (const rule of rules) {
    let applies = inherited;
    if (rule instanceof CSSStyleRule) {
      // Match the surface or its simple states, not a child or a BEM suffix.
      applies = rule.selectorText.split(",").some((part) => {
        const subject = part
          .trim()
          .split(/[\s>+~]/)
          .at(-1);
        const base = subject?.split(/:|\[/, 1)[0] ?? "";
        const classes = base.match(/\.[\w-]+/g);
        return classes?.includes(selector) || (inherited && base.startsWith("&"));
      });
    }
    if (applies && "style" in rule && rule.style instanceof CSSStyleDeclaration) {
      const filter = rule.style.getPropertyValue("backdrop-filter").trim();
      if (filter && filter.toLowerCase() !== "none") {
        found.push("backdrop-filter: " + filter);
      }
      // A shorthand containing var() may not expand into background-image.
      const image = rule.style.backgroundImage || rule.style.background;
      const code = image.replace(/\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, " ");
      if (/\b(?:repeating-)?(?:linear|radial|conic)-gradient\(/i.test(code)) {
        found.push("background: " + image);
      }
    }
    if (rule instanceof CSSGroupingRule) {
      found.push(...effects(rule.cssRules, selector, applies));
    }
  }
  return found;
}

describe("app-surface.css flat backgrounds", () => {
  const rules = parse(
    readFileSync(join(dirname(fileURLToPath(import.meta.url)), "app-surface.css"), "utf8"),
  );

  it.each(surfaces)("%s has a base rule and no backdrop effect or gradient", (selector) => {
    const present = [...rules].some(
      (rule) =>
        rule instanceof CSSStyleRule &&
        rule.selectorText.split(",").some((s) => s.trim() === selector),
    );
    expect(present, "Missing base rule for " + selector).toBe(true);
    expect(effects(rules, selector)).toEqual([]);
  });

  const card = ".metre-surface-timeline-card";
  it.each([
    "backdrop-filter: blur(6px)",
    "background: linear-gradient(var(--metre-card), var(--metre-bg))",
    "background-image: repeating-conic-gradient(red, blue)",
  ])("catches a conditional override: %s", (declaration) => {
    const css = `@media screen {
      @supports (display: grid) { .other, ${card}.active:hover { ${declaration}; } }
    }`;
    expect(effects(parse(css), card)).toHaveLength(1);
  });

  it("catches declarations in a condition nested inside the surface", () => {
    const css = `${card} { @media print { backdrop-filter: blur(2px); } }`;
    expect(effects(parse(css), card)).toEqual(["backdrop-filter: blur(2px)"]);
  });

  it("allows none and ignores examples, quoted text and other elements", () => {
    const css = `
      ${card} {
        backdrop-filter: /* blur(6px) */ none;
        background: var(--metre-card, /* radial-gradient(red, blue) */ none);
        content: "backdrop-filter: blur(4px)";
      }
      ${card}:focus { background-image: url("#linear-gradient(red,blue)"); }
      ${card}__meta, ${card} .other, :not(${card}) { backdrop-filter: blur(1px); }
    `;
    expect(effects(parse(css), card)).toEqual([]);
  });
});
