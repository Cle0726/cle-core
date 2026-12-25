// @vitest-environment jsdom
// K6: native port of laolao-motion-system.css, and the assistant footer order kept from laolao-divider.css.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const read = (name: string) => readFileSync(resolve(here, name), "utf8");
const stripComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "");
const importSpecifiers = (css: string) =>
  [...stripComments(css).matchAll(/@import\s+(?:url\(\s*)?["']([^"']+)["']/g)].map((m) => m[1]);

const PORTS = ["motion-system.css"] as const;
const BOOT_PORTS = {
  "motion-system.css": "boot/892-motion-system.css",
} as const;

/** Selectors of the rules that follow a `对齐 …` comment. */
function alignedSelectors(css: string): string[] {
  return [...css.matchAll(/\/\* 对齐 [^*]*\*\/\s*([^{]+)\{/g)].map((m) => m[1].trim());
}

// Split only top-level selector alternatives; nested :is/:where selectors
// may themselves contain commas and nested parentheses.
function selectorAlternatives(selector: string): string[] {
  const alternatives: string[] = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < selector.length; index += 1) {
    const char = selector[index];
    if (char === "(") {
      depth += 1;
    } else if (char === ")") {
      depth -= 1;
    } else if (char === "," && depth === 0) {
      alternatives.push(selector.slice(start, index));
      start = index + 1;
    }
  }
  alternatives.push(selector.slice(start));
  return alternatives;
}

describe("K6 motion-system native port", () => {
  const imports = importSpecifiers(read("../styles.css"));

  it("uses the existing stylesheet boot glob without entrypoint imports", () => {
    const registry = read("../boot/registry.ts");
    expect(registry).toContain('import.meta.glob("../styles/boot/*.css", { eager: true })');
    expect(imports.filter((entry) => PORTS.some((name) => entry.endsWith(name)))).toEqual([]);
    expect(BOOT_PORTS[PORTS[0]]).toMatch(/^boot\/892-/);
  });

  it.each(PORTS)("%s has no !important, :host-context() or ID specificity padding", (name) => {
    const css = stripComments(read(BOOT_PORTS[name]));
    expect(css.trim().length).toBeGreaterThan(0);
    expect(css).not.toMatch(/!important/i);
    expect(css).not.toContain(":host-context");
    expect(css).not.toMatch(/:not\(#/);
  });

  it.each(PORTS)("every aligned rule in %s is narrowed by :where(<legacy selector>)", (name) => {
    const selectors = alignedSelectors(read(BOOT_PORTS[name]));
    expect(selectors.length).toBeGreaterThan(0);
    for (const selector of selectors) {
      for (const alternative of selectorAlternatives(selector)) {
        expect(alternative, selector).toMatch(/:where\(/);
      }
    }
  });

  it("motion-system keeps the legacy tokens, keyframes and reduced-motion reset", () => {
    const css = stripComments(read(BOOT_PORTS["motion-system.css"]));
    for (const token of [
      "--motion-instant: 90ms",
      "--motion-fast: 160ms",
      "--motion-base: 220ms",
      "--motion-slow: 420ms",
      "--pinkie-motion-ease-out: cubic-bezier(0.2, 0.78, 0.28, 1)",
      "--pinkie-motion-ease-standard: cubic-bezier(0.4, 0, 0.2, 1)",
      "--pinkie-motion-ease-spring: cubic-bezier(0.34, 1.32, 0.64, 1)",
    ]) {
      expect(css).toContain(token);
    }
    expect(css).toContain("@keyframes laolao-motion-pop-in");
    expect(css).toContain("@keyframes laolao-motion-page-in");
    expect(css).toMatch(
      /@media \(prefers-reduced-motion: reduce\)[\s\S]*--motion-instant: 0\.01ms/,
    );
    expect(css).toContain("transform: translate3d(0, 1px, 0) scale(0.97)");
  });

  it("does not override or read the shared base easings", () => {
    const motion = stripComments(read(BOOT_PORTS["motion-system.css"]));
    const names = (matches: Iterable<RegExpMatchArray>) => [...matches].map((match) => match[1]);
    const declarations = names(motion.matchAll(/(?:^|[;{])\s*(--[\w-]+)\s*:/g));
    const references = names(motion.matchAll(/\bvar\(\s*(--[\w-]+)/g));
    expect(declarations.filter((name) => name.startsWith("--ease-"))).toEqual([]);
    expect(references.filter((name) => name.startsWith("--ease-"))).toEqual([]);
    expect(declarations).toContain("--pinkie-motion-ease-standard");
    expect(motion).toContain("var(--pinkie-motion-ease-out)");
    expect(motion).toContain("var(--pinkie-motion-ease-spring)");
    expect(motion).toContain("var(--pinkie-motion-ease-standard)");
    expect(read("base.css")).toContain("--ease-out: cubic-bezier(0.16, 1, 0.3, 1)");
    expect(read("base.css")).toContain("--ease-in-out: cubic-bezier(0.4, 0, 0.2, 1)");
    expect(read("base.css")).toContain("--ease-spring: cubic-bezier(0.34, 1.56, 0.64, 1)");
  });

  it("leaves external theme curve definitions alone in both skins", () => {
    const root = document.documentElement;
    const originalMode = root.getAttribute("data-laolao-mode");
    const style = document.createElement("style");
    style.textContent = read(BOOT_PORTS["motion-system.css"]);
    const outside = document.createElement("style");
    outside.textContent =
      ":root { --ease-in: ease-in; --ease-standard: linear; --ease-in-out: ease-in-out; }";
    document.head.append(style);
    const token = (element: Element, key: string) =>
      getComputedStyle(element).getPropertyValue(key).replace(/\s+/g, "");
    try {
      for (const mode of ["project", "metre"]) {
        root.setAttribute("data-laolao-mode", mode);
        expect(token(root, "--ease-in")).toBe("");
        expect(token(root, "--ease-standard")).toBe("");
        expect(token(root, "--ease-in-out")).toBe("");
        document.head.insertBefore(outside, style);
        expect(token(root, "--ease-in")).toBe("ease-in");
        expect(token(root, "--ease-standard")).toBe("linear");
        expect(token(root, "--ease-in-out")).toBe("ease-in-out");
        expect(token(root, "--pinkie-motion-ease-standard")).toBe("cubic-bezier(0.4,0,0.2,1)");
        outside.remove();
      }
    } finally {
      style.remove();
      outside.remove();
      if (originalMode === null) {
        root.removeAttribute("data-laolao-mode");
      } else {
        root.setAttribute("data-laolao-mode", originalMode);
      }
    }
  });

  it("keeps the assistant footer model chip before the hover-only timestamp (#702)", () => {
    const css = stripComments(read("boot/893-divider.css"))
      .replaceAll(':where(:not([data-laolao-mode="metre"]))', "")
      .replace(/\s+/g, " ");
    expect(css).toMatch(
      /html \.chat-group\.assistant \.chat-group-footer \.msg-meta__summary > \.chat-group-timestamp \{\s*order: 1;/,
    );
    expect(css).toMatch(
      /\.chat-group\.assistant \.chat-group-footer__meta > :is\(\.msg-meta__summary, \.msg-meta\):has\(\.msg-meta__model\) \{\s*order: -1;/,
    );
  });
});
