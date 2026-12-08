import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const stylesCss = readFileSync(resolve(here, "../styles.css"), "utf8");
const metreKeysRaw = readFileSync(resolve(here, "metre-keys.css"), "utf8");

const METRE_SCOPE = 'html[data-laolao-mode="metre"]';
const GROUP_AT_RULE = /^@(?:media|supports|container|layer)\b/i;
const KEYFRAMES_AT_RULE = /^@(?:-[a-z]+-)?keyframes\b/i;
const MK_TOKENS = [
  "--mk-ink",
  "--mk-paper",
  "--mk-rule",
  "--mk-hover",
  "--mk-press",
  "--mk-run",
  "--mk-done",
  "--mk-wait",
  "--mk-fail",
  "--mk-off",
];

type CssBlock = { prelude: string; body: string };
type StyleRule = CssBlock & { conditions: string[] };

function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, "");
}

// Top-level `prelude { body }` blocks; bodies stay opaque so nested blocks are handled by the caller.
function parseBlocks(css: string): CssBlock[] {
  const blocks: CssBlock[] = [];
  let depth = 0;
  let preludeStart = 0;
  let bodyStart = 0;
  let prelude = "";
  let quote = "";
  for (let i = 0; i < css.length; i += 1) {
    const ch = css[i];
    if (quote) {
      if (ch === "\\") {
        i += 1;
      } else if (ch === quote) {
        quote = "";
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === "{") {
      if (depth === 0) {
        prelude = css.slice(preludeStart, i).trim();
        bodyStart = i + 1;
      }
      depth += 1;
    } else if (ch === "}") {
      depth -= 1;
      if (depth === 0) {
        blocks.push({ prelude, body: css.slice(bodyStart, i) });
        preludeStart = i + 1;
      }
    } else if (ch === ";" && depth === 0) {
      preludeStart = i + 1;
    }
  }
  return blocks;
}

// Flattens @media / @supports / @container / @layer wrappers and drops @keyframes bodies.
function collectStyleRules(css: string, conditions: string[] = []): StyleRule[] {
  return parseBlocks(css).flatMap((block) => {
    if (KEYFRAMES_AT_RULE.test(block.prelude)) {
      return [];
    }
    if (GROUP_AT_RULE.test(block.prelude)) {
      return collectStyleRules(block.body, [...conditions, block.prelude]);
    }
    return [{ ...block, conditions }];
  });
}

function splitSelectorList(prelude: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < prelude.length; i += 1) {
    const ch = prelude[i];
    if (ch === "(" || ch === "[") {
      depth += 1;
    } else if (ch === ")" || ch === "]") {
      depth -= 1;
    } else if (ch === "," && depth === 0) {
      parts.push(prelude.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(prelude.slice(start));
  return parts.map((part) => part.trim()).filter(Boolean);
}

const metreKeysCss = stripComments(metreKeysRaw);
const rules = collectStyleRules(metreKeysCss);

describe("metre-keys.css wiring", () => {
  it("is imported explicitly by styles.css", () => {
    expect(stylesCss).toMatch(/^@import\s+(?:url\()?["']\.\/styles\/metre-keys\.css["']\)?\s*;/m);
  });

  it("uses no !important and no :host-context(", () => {
    expect(metreKeysCss).not.toContain("!important");
    expect(metreKeysCss).not.toContain(":host-context(");
  });

  it("scopes every selector under the metre mode so the other modes are untouched", () => {
    // The one intentional non-Metre rule: keeps the backstage strip hidden outside Metre mode.
    const backstageHide = ".pk-metre-backstage";
    expect(rules.length).toBeGreaterThan(0);
    const entries = rules.flatMap((rule) =>
      splitSelectorList(rule.prelude).map((selector) => ({ rule, selector })),
    );
    const backstageRules = entries.filter(({ selector }) => selector === backstageHide);
    expect(backstageRules).toHaveLength(1);
    for (const { rule } of backstageRules) {
      expect(rule.body.replace(/\s+/g, "").replace(/;$/, "")).toBe("display:none");
    }
    const unscoped = entries
      .map(({ selector }) => selector)
      .filter((selector) => selector !== backstageHide && !selector.startsWith(METRE_SCOPE));
    expect(unscoped).toEqual([]);
  });

  it("defines the Metre key surface tokens on the metre root", () => {
    const root = rules.find((rule) => rule.conditions.length === 0 && rule.prelude === METRE_SCOPE);
    expect(root).toBeDefined();
    for (const token of MK_TOKENS) {
      expect(root?.body).toMatch(new RegExp(`(?:^|[;{\\s])${token}\\s*:`));
    }
  });

  it("overrides --mk-wait for dark and night themes", () => {
    const override = rules.find(
      (rule) =>
        rule.prelude.includes('[data-theme="dark"]') &&
        rule.prelude.includes("[data-pinkie-night]") &&
        /--mk-wait\s*:\s*#d9a85c\b/i.test(rule.body),
    );
    expect(override).toBeDefined();
  });

  it("respects prefers-reduced-motion: reduce", () => {
    const reduced = rules.filter((rule) =>
      rule.conditions.some((condition) => /prefers-reduced-motion\s*:\s*reduce/i.test(condition)),
    );
    expect(reduced.length).toBeGreaterThan(0);
    expect(reduced.some((rule) => /\b(?:animation|transition)\b/.test(rule.body))).toBe(true);
  });

  it("leaves the drop-player x positioned by the engine menu (absolute, at the row end)", () => {
    // laolao-metre-engine.css places `.pk-eng-menu__drop` with position: absolute; any
    // position here outranks it and drops the x back into flow as a full-width block.
    const positioning = rules.filter(
      (rule) =>
        rule.prelude.includes(".pk-eng-menu__drop") && /(?:^|[;{\s])position\s*:/.test(rule.body),
    );
    expect(positioning.map((rule) => rule.prelude)).toEqual([]);
  });

  it("keeps the other keys position: relative for their beat line", () => {
    const relative = rules.filter(
      (rule) =>
        rule.conditions.length === 0 && /(?:^|[;{\s])position\s*:\s*relative\b/.test(rule.body),
    );
    const prelude = relative.map((rule) => rule.prelude).join(",");
    for (const key of [
      ".pk-eng-btn",
      ".pk-eng-stop",
      ".pk-eng-menu__back",
      ".pk-mb-act",
      ".pk-metre-board__btn",
      ".pk-bs__sync",
    ]) {
      expect(prelude).toContain(key);
    }
  });

  it("respects data-pinkie-reduce-motion", () => {
    const reduced = rules.filter((rule) => rule.prelude.includes("[data-pinkie-reduce-motion"));
    expect(reduced.length).toBeGreaterThan(0);
    expect(reduced.some((rule) => /\b(?:animation|transition)\b/.test(rule.body))).toBe(true);
  });
});
