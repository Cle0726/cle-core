import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const METRE_SCOPE = 'html[data-laolao-mode="metre"]';
const SPECIFICITY_BUMP = ":not(#_mu)";

const metreUndoCss = readFileSync(resolve(import.meta.dirname, "metre-undo.css"), "utf8");
const stylesCss = readFileSync(resolve(import.meta.dirname, "../styles.css"), "utf8");

type CssRule = {
  selectors: string[];
  body: string;
};

function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "");
}

function normalize(text: string): string {
  return text
    .replace(/\s+/g, " ")
    .replace(/\s*:\s*/g, ": ")
    .trim();
}

function normalizeSelector(selector: string): string {
  return selector.replace(/\s+/g, " ").trim();
}

function splitSelectors(prelude: string): string[] {
  const selectors: string[] = [];
  let depth = 0;
  let current = "";
  for (const char of prelude) {
    if (char === "(") {
      depth += 1;
    } else if (char === ")") {
      depth -= 1;
    }
    if (char === "," && depth === 0) {
      selectors.push(normalizeSelector(current));
      current = "";
    } else {
      current += char;
    }
  }
  selectors.push(normalizeSelector(current));
  return selectors.filter((selector) => selector.length > 0);
}

function parseRules(source: string): CssRule[] {
  const text = stripComments(source);
  const rules: CssRule[] = [];
  const stack: { prelude: string; start: number }[] = [];
  let segmentStart = 0;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === "{") {
      stack.push({ prelude: text.slice(segmentStart, index).trim(), start: index + 1 });
      segmentStart = index + 1;
    } else if (char === "}") {
      const block = stack.pop();
      if (block !== undefined && !block.prelude.startsWith("@")) {
        rules.push({
          selectors: splitSelectors(block.prelude),
          body: text.slice(block.start, index),
        });
      }
      segmentStart = index + 1;
    } else if (char === ";") {
      segmentStart = index + 1;
    }
  }
  return rules;
}

const rules = parseRules(metreUndoCss);
const allSelectors = rules.flatMap((rule) => rule.selectors);

function declarationsFor(matches: (selector: string) => boolean): string {
  return rules
    .filter((rule) =>
      rule.selectors.some((selector) =>
        matches(normalizeSelector(selector.replaceAll(SPECIFICITY_BUMP, ""))),
      ),
    )
    .map((rule) => normalize(rule.body))
    .join(" ");
}

type CoreRule = {
  name: string;
  matches: (selector: string) => boolean;
  declarations: string[];
};

const coreRules: CoreRule[] = [
  {
    name: ".pinkie-archive-undo",
    matches: (selector) => selector.endsWith(".pinkie-archive-undo"),
    declarations: [
      "bottom: 176px",
      "border-radius: 6px",
      "var(--metre-surface)",
      "var(--metre-line)",
      "var(--metre-text)",
      "var(--metre-pop-shadow)",
    ],
  },
  {
    name: ".pinkie-archive-undo button",
    matches: (selector) => selector.endsWith(".pinkie-archive-undo button"),
    declarations: ["border-radius: 4px", "var(--metre-cobalt)"],
  },
  {
    name: ".pinkie-archive-undo button:hover",
    matches: (selector) => selector.includes(".pinkie-archive-undo button:hover"),
    declarations: ["var(--metre-hover)"],
  },
  {
    name: ".pinkie-archive-undo button:disabled",
    matches: (selector) => selector.includes(".pinkie-archive-undo button:disabled"),
    declarations: ["var(--metre-muted)"],
  },
  {
    name: ".pinkie-archive-undo button:focus-visible",
    matches: (selector) => selector.includes(".pinkie-archive-undo button:focus-visible"),
    declarations: ["outline: 2px solid var(--metre-cobalt)"],
  },
];

describe("metre-undo.css", () => {
  it("is imported by styles.css", () => {
    expect(stylesCss).toContain('@import "./styles/metre-undo.css";');
  });

  it("contains no !important anywhere, including comments", () => {
    expect(metreUndoCss).not.toMatch(/!\s*important/i);
  });

  it("contains no :host-context", () => {
    expect(metreUndoCss).not.toContain(":host-context");
  });

  it("declares at least one rule", () => {
    expect(allSelectors.length).toBeGreaterThan(0);
  });

  it("lifts the toast above the composer and Metre/model footer (win-coord #7517941287)", () => {
    const toastBody = declarationsFor((selector) => selector.endsWith(".pinkie-archive-undo"));
    expect(toastBody).toContain("bottom: 176px");
    expect(toastBody).not.toContain("bottom: 32px");
    expect(metreUndoCss).toContain("#7517941287");
  });

  it("scopes every selector under the metre mode root", () => {
    const unscoped = allSelectors.filter((selector) => !selector.startsWith(METRE_SCOPE));
    expect(unscoped).toEqual([]);
  });

  it("bumps every selector with :not(#_mu) to outrank the night-mode undo rule", () => {
    const unbumped = allSelectors.filter((selector) => !selector.includes(SPECIFICITY_BUMP));
    expect(unbumped).toEqual([]);
  });

  it.each(coreRules)("styles $name", ({ matches, declarations }) => {
    const body = declarationsFor(matches);
    expect(body).not.toBe("");
    for (const declaration of declarations) {
      expect(body).toContain(declaration);
    }
  });
});
