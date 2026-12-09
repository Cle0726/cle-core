import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const read = (rel: string) => readFileSync(resolve(here, rel), "utf8");

const entry = read("../styles.css");
const sheets = {
  "boot/740-learning-library.css": read("boot/740-learning-library.css"),
  "boot/741-tool-rows.css": read("boot/741-tool-rows.css"),
};
const library = sheets["boot/740-learning-library.css"];
const toolRows = sheets["boot/741-tool-rows.css"];

const NIGHT = /data-pinkie-night/;
const DARK_MODE = /data-theme-mode=["']?dark["']?/;

const stripComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "");

// Innermost rules only: the selector is whatever precedes a brace-free block,
// so rules nested inside @media still yield their own selector text.
function rules(css: string): Array<{ selector: string; body: string }> {
  const out: Array<{ selector: string; body: string }> = [];
  for (const m of stripComments(css).matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    out.push({ selector: m[1].trim(), body: m[2] });
  }
  return out;
}

function alphaOf(color: string): number {
  const args = color
    .replace(/^rgba?\(|\)$/g, "")
    .split(/[\s,/]+/)
    .filter(Boolean);
  if (args.length < 4) {
    return 1;
  }
  const raw = args[3];
  return raw.endsWith("%") ? Number.parseFloat(raw) / 100 : Number.parseFloat(raw);
}

describe("styles.css entry", () => {
  it.each(["learning-library.css", "chat/tool-rows.css"])(
    "does not import %s by hand (auto-imported from styles/boot by boot/registry.ts)",
    (file) => {
      const escaped = file.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
      expect(entry).not.toMatch(new RegExp(`@import\\s+(?:url\\()?["'][^"']*${escaped}["']`));
    },
  );
});

describe.each(Object.entries(sheets))("%s", (_name, css) => {
  it("has no !important, not even in comments", () => {
    expect(css).not.toMatch(/!important/i);
  });

  it("has no :host-context", () => {
    expect(css).not.toContain(":host-context");
  });

  it("supports both dark selectors", () => {
    expect(css).toMatch(NIGHT);
    expect(css).toMatch(DARK_MODE);
  });
});

describe("learning-library.css", () => {
  it.each([".pinkie-library", ".pinkie-reader", "--lib-paper", "--lib-accent", "--lib-highlight"])(
    "keeps %s",
    (token) => {
      expect(library).toContain(token);
    },
  );

  it("keeps html:not(#p1):not(#p2) specificity for [hidden]", () => {
    expect(stripComments(library)).toMatch(/html:not\(#p1\):not\(#p2\)[^{,]*\[hidden\]/);
  });
});

describe("chat/tool-rows.css", () => {
  it("keeps 3-id specificity on .pinkie-process", () => {
    expect(toolRows).toContain("html:not(#p1):not(#p2):not(#p3) .pinkie-process");
  });

  it.each(["--tr-read", "--tr-write", "--tr-edit", "--tr-exec", ".cle-run", ".chat-tool-msg-body"])(
    "keeps %s",
    (token) => {
      expect(toolRows).toContain(token);
    },
  );

  it("honours prefers-reduced-motion", () => {
    expect(toolRows).toMatch(/@media\s*\(\s*prefers-reduced-motion:\s*reduce\s*\)/);
  });

  it("keeps night-mode --tr-mute alpha >= 0.53", () => {
    const alphas = rules(toolRows)
      .filter(({ selector }) => NIGHT.test(selector) || DARK_MODE.test(selector))
      .flatMap(({ body }) =>
        [...body.matchAll(/--tr-mute\s*:\s*(rgba?\([^)]*\))/g)].map((m) => alphaOf(m[1])),
      );
    expect(alphas.length).toBeGreaterThan(0);
    for (const alpha of alphas) {
      expect(Number.isFinite(alpha)).toBe(true);
      expect(alpha).toBeGreaterThanOrEqual(0.53);
    }
  });
});
