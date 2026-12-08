import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));

const SKIN_STYLESHEETS = [
  "skin-theme.css",
  "skin-ui-subtraction.css",
  "skin-redesign.css",
  "night-skin.css",
  "ui-font.css",
] as const;

const stripComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "");

const readSkin = (name: string) => readFileSync(resolve(here, name), "utf8");

const importSpecifiers = (css: string) =>
  [...stripComments(css).matchAll(/@import\s+(?:url\(\s*)?["']([^"']+)["']/g)].map(
    (match) => match[1],
  );

describe("M9-1 skin stylesheet imports", () => {
  const stylesCss = readFileSync(resolve(here, "../styles.css"), "utf8");
  const imports = importSpecifiers(stylesCss);

  it("imports all five skin stylesheets from styles.css", () => {
    for (const name of SKIN_STYLESHEETS) {
      expect(imports).toContain(`./styles/${name}`);
    }
  });

  it("keeps the skin cascade order", () => {
    const positions = SKIN_STYLESHEETS.map((name) => imports.indexOf(`./styles/${name}`));
    const rawPositions = SKIN_STYLESHEETS.map((name) => stylesCss.indexOf(name));

    for (let i = 1; i < SKIN_STYLESHEETS.length; i++) {
      expect(positions[i - 1]).toBeLessThan(positions[i]);
      expect(rawPositions[i - 1]).toBeLessThan(rawPositions[i]);
    }
  });

  it.each(SKIN_STYLESHEETS)(
    "%s exists, is non-empty and avoids !important / :host-context",
    (name) => {
      expect(existsSync(resolve(here, name))).toBe(true);

      const css = stripComments(readSkin(name));
      expect(css.trim().length).toBeGreaterThan(0);
      expect(css).not.toMatch(/!important/i);
      expect(css).not.toContain(":host-context");
    },
  );

  it("night-skin.css is scoped to data-pinkie-night", () => {
    expect(stripComments(readSkin("night-skin.css"))).toContain("data-pinkie-night");
  });

  it("ui-font.css defines font rules", () => {
    expect(stripComments(readSkin("ui-font.css"))).toMatch(/--font-body|font-family/);
  });
});
