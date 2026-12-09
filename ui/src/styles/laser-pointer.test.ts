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

  it("keeps the overlay canvas click-through", () => {
    const block = rules.match(/#pinkie-laser-canvas[^{]*\{([^}]*)\}/);
    expect(block?.[1]).toMatch(/pointer-events:\s*none/);
  });
});
