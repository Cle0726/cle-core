// K6: native ports of laolao-motion-system.css and laolao-divider.css (no !important).
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const read = (name: string) => readFileSync(resolve(here, name), "utf8");
const stripComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "");
const importSpecifiers = (css: string) =>
  [...stripComments(css).matchAll(/@import\s+(?:url\(\s*)?["']([^"']+)["']/g)].map((m) => m[1]);

const PORTS = ["motion-system.css", "divider.css"] as const;
const BOOT_PORTS = {
  "motion-system.css": "boot/892-motion-system.css",
  "divider.css": "boot/893-divider.css",
} as const;

/** Selectors of the rules that follow a `对齐 …` comment. */
function alignedSelectors(css: string): string[] {
  return [...css.matchAll(/\/\* 对齐 [^*]*\*\/\s*([^{]+)\{/g)].map((m) => m[1].trim());
}

describe("K6 motion-system / divider native ports", () => {
  const imports = importSpecifiers(read("../styles.css"));

  it("uses the existing stylesheet boot glob, motion-system before divider, without entrypoint imports", () => {
    const registry = read("../boot/registry.ts");
    expect(registry).toContain('import.meta.glob("../styles/boot/*.css", { eager: true })');
    expect(imports.filter((entry) => PORTS.some((name) => entry.endsWith(name)))).toEqual([]);
    expect(Object.values(BOOT_PORTS).toSorted()).toEqual(Object.values(BOOT_PORTS));
    expect(BOOT_PORTS[PORTS[0]]).toMatch(/^boot\/892-/);
    expect(BOOT_PORTS[PORTS[1]]).toMatch(/^boot\/893-/);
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
      for (const alternative of selector.split(/,(?![^()]*\))/)) {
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
      "--pinkie-motion-ease-out: cubic-bezier(.2, .78, .28, 1)",
      "--pinkie-motion-ease-spring: cubic-bezier(.34, 1.32, .64, 1)",
    ]) {
      expect(css).toContain(token);
    }
    expect(css).toContain("@keyframes laolao-motion-pop-in");
    expect(css).toContain("@keyframes laolao-motion-page-in");
    expect(css).toMatch(
      /@media \(prefers-reduced-motion: reduce\)[\s\S]*--motion-instant: 0\.01ms/,
    );
    expect(css).toContain("transform: translate3d(0, 1px, 0) scale(.97)");
  });

  it("does not override or read the shared base easings", () => {
    const motion = stripComments(read(BOOT_PORTS["motion-system.css"]));
    expect(motion).not.toMatch(/--ease-(out|spring)(?![\w-])/);
    expect(motion).toContain("var(--pinkie-motion-ease-out)");
    expect(motion).toContain("var(--pinkie-motion-ease-spring)");
    expect(read("base.css")).toContain("--ease-out: cubic-bezier(0.16, 1, 0.3, 1)");
    expect(read("base.css")).toContain("--ease-spring: cubic-bezier(0.34, 1.56, 0.64, 1)");
  });

  it("divider keeps the day / night tokens, the ✦ separator and the user rule line", () => {
    const css = stripComments(read(BOOT_PORTS["divider.css"]));
    expect(css).toMatch(/^html \{[^}]*--pv-accent: #e94f91/m);
    expect(css).toMatch(/^html\[data-pinkie-night\] \{[^}]*--pv-accent: #ff7fb3/m);
    expect(css).toContain('content: "✦"');
    expect(css).toContain("border-right: 3px solid var(--pv-accent)");
    expect(css).toMatch(/\.chat-group\.user:first-child::before[\s\S]*display: none/);
  });

  it("divider puts the assistant footer model chip before the hover-only timestamp (#702)", () => {
    const css = stripComments(read(BOOT_PORTS["divider.css"]));
    expect(css).toMatch(
      /html \.chat-group\.assistant \.chat-group-footer \.msg-meta__summary > \.chat-group-timestamp \{\s*order: 1;/,
    );
    expect(css).toMatch(
      /\.chat-group\.assistant \.chat-group-footer__meta > :is\(\.msg-meta__summary, \.msg-meta\):has\(\.msg-meta__model\) \{\s*order: -1;/,
    );
  });
});
