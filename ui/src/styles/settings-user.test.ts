import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (file: string) => readFileSync(path.resolve(here, file), "utf8");

const css = read("./settings-user.css");

interface CssRule {
  selector: string;
  body: string;
  media: string | null;
}

type Specificity = [number, number, number];

function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "");
}

function collectRules(source: string, media: string | null = null, out: CssRule[] = []): CssRule[] {
  let index = 0;
  let segmentStart = 0;
  while (index < source.length) {
    if (source[index] !== "{") {
      index += 1;
      continue;
    }
    const prelude = source
      .slice(segmentStart, index)
      .trim()
      .replace(/\s+/g, " ")
      .replace(/,\s*/g, ",")
      .replace(/\(\s+/g, "(")
      .replace(/\s+\)/g, ")");
    let depth = 1;
    let end = index + 1;
    while (end < source.length && depth > 0) {
      if (source[end] === "{") {
        depth += 1;
      } else if (source[end] === "}") {
        depth -= 1;
      }
      end += 1;
    }
    const body = source.slice(index + 1, end - 1);
    if (prelude.startsWith("@")) {
      collectRules(body, prelude, out);
    } else {
      out.push({ selector: prelude, body, media });
    }
    index = end;
    segmentStart = end;
  }
  return out;
}

/** Split on commas that are not inside (...) or [...]. */
function splitTopLevel(list: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < list.length; i += 1) {
    const ch = list[i];
    if (ch === "(" || ch === "[") {
      depth += 1;
    } else if (ch === ")" || ch === "]") {
      depth -= 1;
    } else if (ch === "," && depth === 0) {
      parts.push(list.slice(start, i).trim());
      start = i + 1;
    }
  }
  parts.push(list.slice(start).trim());
  return parts.filter(Boolean);
}

function add(a: Specificity, b: Specificity): Specificity {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

function compare(a: Specificity, b: Specificity): number {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

function maxOf(list: Specificity[]): Specificity {
  return list.reduce<Specificity>(
    (best, next) => (compare(next, best) > 0 ? next : best),
    [0, 0, 0],
  );
}

function closingParen(selector: string, open: number): number {
  let depth = 1;
  let i = open + 1;
  while (i < selector.length && depth > 0) {
    if (selector[i] === "(") {
      depth += 1;
    } else if (selector[i] === ")") {
      depth -= 1;
    }
    i += 1;
  }
  return i;
}

/** Selectors Level 4 specificity of one complex selector (no commas at top level). */
function specificity(selector: string): Specificity {
  let total: Specificity = [0, 0, 0];
  let i = 0;
  const ident = /^-?[_a-zA-Z][\w-]*/;
  while (i < selector.length) {
    const ch = selector[i];
    const rest = selector.slice(i);
    if (ch === "#") {
      const name = ident.exec(rest.slice(1))?.[0] ?? "";
      total = add(total, [1, 0, 0]);
      i += 1 + name.length;
    } else if (ch === ".") {
      const name = ident.exec(rest.slice(1))?.[0] ?? "";
      total = add(total, [0, 1, 0]);
      i += 1 + name.length;
    } else if (ch === "[") {
      total = add(total, [0, 1, 0]);
      i = selector.indexOf("]", i) + 1;
    } else if (rest.startsWith("::")) {
      const name = ident.exec(rest.slice(2))?.[0] ?? "";
      total = add(total, [0, 0, 1]);
      i += 2 + name.length;
    } else if (ch === ":") {
      const name = ident.exec(rest.slice(1))?.[0] ?? "";
      const after = i + 1 + name.length;
      if (selector[after] === "(") {
        const end = closingParen(selector, after);
        const inner = selector.slice(after + 1, end - 1);
        if (name === "where") {
          // zero
        } else if (name === "not" || name === "is" || name === "has") {
          total = add(total, maxOf(splitTopLevel(inner).map(specificity)));
        } else {
          total = add(total, [0, 1, 0]);
        }
        i = end;
      } else {
        total = add(total, [0, 1, 0]);
        i = after;
      }
    } else if (/[a-zA-Z]/.test(ch)) {
      const name = ident.exec(rest)?.[0] ?? ch;
      total = add(total, [0, 0, 1]);
      i += name.length;
    } else {
      i += 1;
    }
  }
  return total;
}

function declares(body: string, property: string): boolean {
  return new RegExp(`(?:^|[;{\\s])${property}\\s*:`).test(body);
}

function lastCompound(selector: string): string {
  const compounds = selector.trim().split(/\s*[\s>+~]\s*/);
  return compounds[compounds.length - 1] ?? "";
}

const rules = collectRules(stripComments(css));
const selectors = rules.flatMap((rule) =>
  splitTopLevel(rule.selector).map((selector) => ({
    selector,
    body: rule.body,
    media: rule.media,
  })),
);

describe("settings-user.css (K6-17b, migrated from laolao-settings-user.css)", () => {
  it("is wired into the app stylesheet", () => {
    expect(read("boot/250-settings-user.css")).toMatch(/@import "\.\.\/settings-user\.css";/);
  });

  it("has no forced-priority marker and no host-context selector", () => {
    // Built at runtime so this file itself carries neither literal.
    const forcedPriority = ["!", "important"].join("");
    const hostContext = [":host", "-context("].join("");
    expect(css.includes(forcedPriority)).toBe(false);
    expect(css.includes(hostContext)).toBe(false);
  });

  it("keeps the narrow settings positioning anchor and switch visible only while active", () => {
    const anchor = selectors.find(
      (rule) =>
        rule.selector ===
        'body[data-pinkie-user-settings="1"] .content-header:has(.config-view-toggle)',
    );
    expect(anchor?.media).toBeNull();
    expect(anchor?.body).toMatch(/display\s*:\s*flex/);
  });

  it("computes specificity the way the cascade does", () => {
    expect(specificity("#laolao-user-settings .a[hidden][hidden]")).toEqual([1, 3, 0]);
    expect(specificity("html:not([data-a], [data-b]) main.content:has(.x) .y")).toEqual([0, 4, 2]);
    expect(specificity("#a#a *::before")).toEqual([2, 0, 1]);
  });

  const hiddenTargets = [
    "#laolao-user-settings",
    "#pinkie-native-user-settings",
    ".pinkie-user-settings__wechat-account",
    ".pinkie-user-settings__model-menu",
    ".pinkie-user-settings__model-choice",
    ".pinkie-user-settings__custom",
    ".pinkie-user-settings__warning",
  ];

  it.each(hiddenTargets)("%s[hidden] outranks every display rule on the same element", (target) => {
    const pattern = new RegExp(`${target.replace(/[.#]/g, "\\$&")}(?![\\w-])`);
    const hiddenRule = selectors.find(
      (rule) =>
        pattern.test(lastCompound(rule.selector)) &&
        lastCompound(rule.selector).includes("[hidden]") &&
        /display\s*:\s*none/.test(rule.body),
    );
    expect(hiddenRule, `${target}[hidden] rule`).toBeDefined();
    const competitors = selectors.filter(
      (rule) =>
        pattern.test(lastCompound(rule.selector)) &&
        !lastCompound(rule.selector).includes("[hidden]") &&
        declares(rule.body, "display"),
    );
    const hidden = specificity(hiddenRule!.selector);
    for (const rule of competitors) {
      expect(compare(hidden, specificity(rule.selector)), rule.selector).toBeGreaterThan(0);
    }
  });

  it("hides [hidden] descendants of the messaging connection above any single-id display rule", () => {
    const rule = selectors.find((entry) =>
      /pinkie-user-settings__messaging-connection \[hidden\]/.test(entry.selector),
    );
    expect(rule).toBeDefined();
    expect(rule!.body).toMatch(/display\s*:\s*none/);
    const strongest = maxOf(
      selectors
        .filter((entry) => declares(entry.body, "display") && !entry.selector.includes("[hidden]"))
        .map((entry) => specificity(entry.selector)),
    );
    expect(compare(specificity(rule!.selector), strongest)).toBeGreaterThan(0);
  });

  it("reduced motion outranks every transition declared in the file", () => {
    const reduced = selectors.filter(
      (rule) =>
        rule.media?.includes("prefers-reduced-motion: reduce") &&
        /transition-duration\s*:\s*0?\.01ms/.test(rule.body) &&
        /scroll-behavior\s*:\s*auto/.test(rule.body),
    );
    expect(reduced.map((rule) => rule.selector)).toEqual([
      ":is(#laolao-user-settings,#pinkie-native-user-settings):is(#laolao-user-settings,#pinkie-native-user-settings) *",
      ":is(#laolao-user-settings,#pinkie-native-user-settings):is(#laolao-user-settings,#pinkie-native-user-settings) *::before",
      ":is(#laolao-user-settings,#pinkie-native-user-settings):is(#laolao-user-settings,#pinkie-native-user-settings) *::after",
    ]);
    const weakest = reduced
      .map((rule) => specificity(rule.selector))
      .reduce((a, b) => (compare(a, b) <= 0 ? a : b));
    const transitions = selectors.filter(
      (rule) =>
        !reduced.includes(rule) && /(?:^|[;{\s])transition(?:-duration)?\s*:/.test(rule.body),
    );
    expect(transitions.length).toBeGreaterThan(0);
    for (const rule of transitions) {
      expect(compare(weakest, specificity(rule.selector)), rule.selector).toBeGreaterThan(0);
    }
  });

  it("settings page hides outrank the native config / layout rules they override", () => {
    const native = collectRules(
      stripComments(read("./config-quick.css") + "\n" + read("./layout.css")),
    ).flatMap((rule) =>
      splitTopLevel(rule.selector).map((selector) => ({
        selector,
        body: rule.body,
        media: rule.media,
      })),
    );
    for (const target of [".qs-container", ".config-view-toggle-row", ".page-sub"]) {
      const pattern = new RegExp(`${target.replace(/\./g, "\\.")}(?![\\w-])`);
      const ours = selectors.find(
        (rule) =>
          rule.selector.startsWith('body[data-pinkie-user-settings="1"]') &&
          pattern.test(lastCompound(rule.selector)) &&
          /display\s*:\s*none/.test(rule.body),
      );
      expect(ours, target).toBeDefined();
      const theirs = native.filter(
        (rule) => pattern.test(lastCompound(rule.selector)) && declares(rule.body, "display"),
      );
      for (const rule of theirs) {
        expect(
          compare(specificity(ours!.selector), specificity(rule.selector)),
          rule.selector,
        ).toBeGreaterThan(0);
      }
    }
  });
});
