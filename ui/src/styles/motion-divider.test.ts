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
const SKINS = ["skin-theme.css", "skin-ui-subtraction.css", "skin-redesign.css", "ui-font.css"];

/** Selectors of the rules that follow a `对齐 …` comment. */
function alignedSelectors(css: string): string[] {
  return [...css.matchAll(/\/\* 对齐 [^*]*\*\/\s*([^{]+)\{/g)].map((m) => m[1].trim());
}

describe("K6 motion-system / divider native ports", () => {
  const imports = importSpecifiers(read("../styles.css"));

  it("imports both ports after every skin sheet, motion-system first", () => {
    const at = (name: string) => imports.indexOf(`./styles/${name}`);
    const lastSkin = Math.max(...SKINS.map(at));
    expect(SKINS.every((name) => at(name) >= 0)).toBe(true);
    expect(at("motion-system.css")).toBeGreaterThan(lastSkin);
    expect(at("divider.css")).toBe(at("motion-system.css") + 1);
  });

  it.each(PORTS)("%s has no !important, :host-context() or ID specificity padding", (name) => {
    const css = stripComments(read(name));
    expect(css.trim().length).toBeGreaterThan(0);
    expect(css).not.toMatch(/!important/i);
    expect(css).not.toContain(":host-context");
    expect(css).not.toMatch(/:not\(#/);
  });

  it.each(PORTS)("every aligned rule in %s is narrowed by :where(<legacy selector>)", (name) => {
    const selectors = alignedSelectors(read(name));
    expect(selectors.length).toBeGreaterThan(0);
    for (const selector of selectors) {
      for (const alternative of selector.split(/,(?![^()]*\))/)) {
        expect(alternative, selector).toMatch(/:where\(/);
      }
    }
  });

  it("motion-system keeps the legacy tokens, keyframes and reduced-motion reset", () => {
    const css = stripComments(read("motion-system.css"));
    for (const token of [
      "--motion-instant: 90ms",
      "--motion-fast: 160ms",
      "--motion-base: 220ms",
      "--motion-slow: 420ms",
      "--ease-out: cubic-bezier(.2, .78, .28, 1)",
      "--ease-spring: cubic-bezier(.34, 1.32, .64, 1)",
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

  it("divider keeps the day / night tokens, the ✦ separator and the user rule line", () => {
    const css = stripComments(read("divider.css"));
    expect(css).toMatch(/^html \{[^}]*--pv-accent: #e94f91/m);
    expect(css).toMatch(/^html\[data-pinkie-night\] \{[^}]*--pv-accent: #ff7fb3/m);
    expect(css).toContain('content: "✦"');
    expect(css).toContain("border-right: 3px solid var(--pv-accent)");
    expect(css).toMatch(/\.chat-group\.user:first-child::before[\s\S]*display: none/);
  });

  it("divider puts the assistant footer model chip before the hover-only timestamp (#702)", () => {
    const css = stripComments(read("divider.css"));
    expect(css).toMatch(
      /html \.chat-group\.assistant \.chat-group-footer \.msg-meta__summary > \.chat-group-timestamp \{\s*order: 1;/,
    );
  });
});
