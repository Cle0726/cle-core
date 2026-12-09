import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const metreCss = readFileSync(resolve(import.meta.dirname, "metre-plan.css"), "utf8");
const stylesCss = readFileSync(resolve(import.meta.dirname, "../styles.css"), "utf8");

const METRE_SCOPE = 'html[data-laolao-mode="metre"]';
const ID_GUARD = ":not(#_m1):not(#_m2):not(#_m3):not(#_m4)";
const PK_TOKENS = [
  "--pk-fg",
  "--pk-mute",
  "--pk-faint",
  "--pk-panel",
  "--pk-chip",
  "--pk-hover",
  "--pk-accent",
  "--pk-accent-ink",
  "--pk-on",
  "--pk-on-line",
  "--pk-good",
  "--pk-solid",
  "--pk-shadow",
] as const;

type CssRule = {
  context: string;
  selectors: string[];
  declarations: Map<string, string>;
};

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, "");
}

function normalizeValue(value: string): string {
  return value
    .trim()
    .replace(/\s+/g, " ")
    .replace(/\s*,\s*/g, ", ");
}

function splitTopLevel(input: string, separator: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = "";
  for (const ch of input) {
    if (ch === "(") {
      depth += 1;
    } else if (ch === ")") {
      depth -= 1;
    }
    if (ch === separator && depth === 0) {
      parts.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  parts.push(current);
  return parts.map((part) => part.trim()).filter((part) => part.length > 0);
}

function parseDeclarations(body: string): Map<string, string> {
  const declarations = new Map<string, string>();
  for (const part of splitTopLevel(body, ";")) {
    const colon = part.indexOf(":");
    if (colon < 0) {
      continue;
    }
    declarations.set(part.slice(0, colon).trim(), normalizeValue(part.slice(colon + 1)));
  }
  return declarations;
}

function parseRules(css: string): CssRule[] {
  const rules: CssRule[] = [];
  const preludes: string[] = [];
  let buffer = "";
  for (const ch of stripComments(css)) {
    if (ch === "{") {
      preludes.push(buffer.slice(buffer.lastIndexOf(";") + 1).trim());
      buffer = "";
    } else if (ch === "}") {
      const prelude = preludes.pop() ?? "";
      if (!prelude.startsWith("@")) {
        rules.push({
          context: preludes.join(" "),
          selectors: splitTopLevel(prelude, ","),
          declarations: parseDeclarations(buffer),
        });
      }
      buffer = "";
    } else {
      buffer += ch;
    }
  }
  return rules;
}

const rules = parseRules(metreCss);
const tokenRules = rules.filter((rule) =>
  [...rule.declarations.keys()].some((prop) => prop.startsWith("--pk-")),
);

function guardedDeclarations(className: string): Map<string, string> {
  const pattern = new RegExp(
    `^${escapeRegExp(METRE_SCOPE)}${escapeRegExp(ID_GUARD)}\\s+${escapeRegExp(className)}$`,
  );
  const merged = new Map<string, string>();
  for (const rule of rules) {
    if (rule.selectors.some((selector) => pattern.test(selector))) {
      for (const [prop, value] of rule.declarations) {
        merged.set(prop, value);
      }
    }
  }
  return merged;
}

describe("metre-plan.css wiring", () => {
  it("is imported from styles.css", () => {
    expect(stylesCss).toContain('@import "./styles/metre-plan.css";');
  });
});

describe("metre-plan.css hygiene", () => {
  it("never uses !important, not even in comments", () => {
    expect(metreCss).not.toMatch(/!\s*important/i);
  });

  it("never uses :host-context", () => {
    expect(metreCss).not.toMatch(/:host-context/i);
  });
});

describe("metre-plan.css .pk-plan token overrides", () => {
  it("scopes every --pk-* override strictly to metre mode .pk-plan", () => {
    expect(tokenRules.length).toBeGreaterThan(0);
    for (const rule of tokenRules) {
      for (const selector of rule.selectors) {
        expect(selector).toMatch(new RegExp(`^${escapeRegExp(METRE_SCOPE)}`));
        expect(selector).toContain(".pk-plan");
      }
    }
  });

  const baseRule = tokenRules.find((rule) =>
    rule.selectors.some((selector) => selector === `${METRE_SCOPE} .pk-plan`),
  );
  const nightRule = tokenRules.find((rule) =>
    rule.selectors.some(
      (selector) =>
        selector.includes("[data-pinkie-night]") && selector.includes('[data-theme="dark"]'),
    ),
  );

  it("defines all 13 tokens in the day rule and overrides --pk-mute at night", () => {
    expect(baseRule).toBeDefined();
    expect(nightRule).toBeDefined();
    expect([...baseRule!.declarations.keys()]).toEqual(expect.arrayContaining([...PK_TOKENS]));
    expect(nightRule!.declarations.has("--pk-mute")).toBe(true);
  });

  it("keeps --pk-shadow a zero-size transparent shadow, never none", () => {
    expect(baseRule?.declarations.get("--pk-shadow")).toBe("0 0 0 0 transparent");
    expect(metreCss).not.toMatch(/--pk-shadow\s*:\s*none/i);
  });
});

describe("metre-plan.css 4-id specificity rules", () => {
  it("rounds .pk-plan to 10px and uses the metre sans font", () => {
    const plan = guardedDeclarations(".pk-plan");
    expect(plan.get("border-radius")).toBe("10px");
    expect(plan.get("font-family") ?? plan.get("font") ?? "").toContain(
      "var(--metre-sans, sans-serif)",
    );
  });

  it("rounds .pk-plan__head to 10px", () => {
    expect(guardedDeclarations(".pk-plan__head").get("border-radius")).toBe("10px");
  });

  it("rounds .pk-plan__label to 4px", () => {
    expect(guardedDeclarations(".pk-plan__label").get("border-radius")).toBe("4px");
  });
});
