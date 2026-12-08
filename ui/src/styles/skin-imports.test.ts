import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));

const SKIN_STYLESHEETS = [
  "skin-theme.css",
  "skin-ui-subtraction.css",
  "skin-redesign.css",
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

  it("imports the four M9-1 skin stylesheets from styles.css", () => {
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

  it("styles.css itself avoids !important / :host-context", () => {
    expect(stylesCss).not.toMatch(/!important/i);
    expect(stylesCss).not.toContain(":host-context(");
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

  // Option B: night-skin.css is deferred to a separate cutover, after the legacy side-layout /
  // sidebar / usage-stats stylesheets with !important light backgrounds have been retired.
  it("does not import night-skin.css yet (deferred night cutover)", () => {
    expect(imports).not.toContain("./styles/night-skin.css");
  });

  it("ui-font.css defines font rules", () => {
    expect(stripComments(readSkin("ui-font.css"))).toMatch(/--font-body|font-family/);
  });
});
