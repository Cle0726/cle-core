// K6 laser-pointer.css guards (mac-review on cle-core#552): no forced-priority
// marker anywhere in the file, comments included (the repo-wide scan reads raw
// text); every night rule also covers the Control UI dark theme; the overlay
// canvas never takes clicks; the footer launcher has a night colour.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const cssPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "./laser-pointer.css");
const css = readFileSync(cssPath, "utf8");
const rules = css.replace(/\/\*[\s\S]*?\*\//g, "");

/** Every selector list (text before a `{`) in the comment-free file. */
const selectors = [...rules.matchAll(/([^{}]+)\{/g)].map((m) => m[1].trim());

describe("laser-pointer.css", () => {
  it("contains no !important, not even in a comment", () => {
    expect(css).not.toContain("!important");
  });

  it("pairs every [data-pinkie-night] selector with [data-theme-mode=dark]", () => {
    const night = selectors.filter((s) => s.includes("[data-pinkie-night]"));
    expect(night.length).toBeGreaterThan(0);
    for (const selector of night) {
      expect(selector).toContain('[data-theme-mode="dark"]');
    }
  });

  it("gives the footer launcher a night colour without overriding its pressed state", () => {
    const entry = selectors.filter(
      (s) => s.includes('[data-theme-mode="dark"]') && s.includes("#pinkie-laser-entry"),
    );
    expect(entry.length).toBeGreaterThan(0);
    for (const selector of entry) {
      expect(selector).toContain(':not([aria-pressed="true"])');
    }
  });

  it("keeps the anchored settings header visible and the fields scrollable on narrow windows", () => {
    expect(rules).toMatch(
      /#pinkie-laser-settings\s*\{[^}]*width:\s*min\(304px,\s*calc\(100vw - 16px\)\)/,
    );
    expect(rules).toMatch(/max-height:\s*min\(600px,\s*calc\(100vh - 56px\)\)/);
    expect(rules).toMatch(/max-height:\s*min\(600px,\s*calc\(100dvh - 56px\)\)/);
    expect(rules).toMatch(/#pinkie-laser-settings h4\s*\{[^}]*flex:\s*none/);
    expect(rules).toMatch(
      /#pinkie-laser-settings \.laser-fields\s*\{[^}]*min-height:\s*0;[^}]*overflow:\s*auto;[^}]*overscroll-behavior:\s*contain/,
    );
    expect(rules).toMatch(/#pinkie-laser-settings \.laser-swatches\s*\{[^}]*flex-wrap:\s*wrap/);
    expect(rules).toMatch(
      /@media \(max-width:\s*280px\)\s*\{\s*#pinkie-laser-settings \.laser-row\s*\{[^}]*grid-template-columns:\s*1fr auto/,
    );
    expect(rules).toMatch(
      /#pinkie-laser-settings \.laser-swatches\s*\{\s*grid-area:\s*2 \/ 1 \/ 3 \/ -1/,
    );
  });

  it("keeps the overlay canvas click-through", () => {
    const block = rules.match(/#pinkie-laser-canvas[^{]*\{([^}]*)\}/);
    expect(block?.[1]).toMatch(/pointer-events:\s*none/);
  });

  it("blocks text selection and iframe capture while drawing with pen or highlighter", () => {
    expect(rules).toMatch(/html\.laolao-laser-on\.laolao-laser-ink[^{]*\{[^}]*user-select:\s*none/);
    expect(rules).toMatch(
      /html\.laolao-laser-on\.laolao-laser-ink[^{]*iframe\s*\{[^}]*pointer-events:\s*none/,
    );
  });
});
