// @vitest-environment node
// Control UI tests cover the K6-27 skin catalog and migrated skin stylesheets.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  auditSkinCssInvariants,
  checkCssBraceBalance,
  resolveSkinMode,
  resolveSkinThemeMode,
  SKIN_MODES,
  SKIN_STYLESHEETS,
  SKIN_WALLPAPERS,
} from "./skin-catalog.ts";

/**
 * Resolves a stylesheet by name under `ui/src/styles/`, tolerating vitest
 * being invoked with cwd at the repo root or at `ui/`.
 */
function resolveStylePath(name: string): string {
  const fromRepoRoot = path.resolve(process.cwd(), "ui/src/styles", name);
  if (existsSync(fromRepoRoot)) {
    return fromRepoRoot;
  }
  const fromUiRoot = path.resolve(process.cwd(), "src/styles", name);
  if (existsSync(fromUiRoot)) {
    return fromUiRoot;
  }
  throw new Error(`Could not resolve stylesheet "${name}" from cwd ${process.cwd()}`);
}

function readStyle(name: string): string {
  return readFileSync(resolveStylePath(name), "utf8");
}

function readStylesCss(): string {
  const fromRepoRoot = path.resolve(process.cwd(), "ui/src/styles.css");
  if (existsSync(fromRepoRoot)) {
    return readFileSync(fromRepoRoot, "utf8");
  }
  const fromUiRoot = path.resolve(process.cwd(), "src/styles.css");
  if (existsSync(fromUiRoot)) {
    return readFileSync(fromUiRoot, "utf8");
  }
  throw new Error(`Could not resolve ui/src/styles.css from cwd ${process.cwd()}`);
}

describe("skin-catalog pure helpers", () => {
  it("exposes the six skin modes", () => {
    expect(SKIN_MODES).toEqual([
      "chat",
      "project",
      "thinking",
      "learning",
      "unrestricted",
      "metre",
    ]);
  });

  it("lists metadata for exactly the three migrated stylesheets", () => {
    expect(SKIN_STYLESHEETS).toHaveLength(3);
    const fileNames = SKIN_STYLESHEETS.map((s) => s.fileName);
    expect(fileNames).toEqual(["skin-theme.css", "skin-ui-subtraction.css", "skin-redesign.css"]);
    for (const entry of SKIN_STYLESHEETS) {
      expect(entry.legacySource.length).toBeGreaterThan(0);
      expect(entry.legacyLineCount).toBeGreaterThan(0);
      expect(entry.description.length).toBeGreaterThan(0);
    }
  });

  it("maps every skin mode to a wallpaper path", () => {
    for (const mode of SKIN_MODES) {
      expect(SKIN_WALLPAPERS[mode]).toMatch(/^\.\/laolao-wallpaper.*\.png$/);
    }
  });

  describe("resolveSkinMode", () => {
    it("returns known modes unchanged", () => {
      for (const mode of SKIN_MODES) {
        expect(resolveSkinMode(mode)).toBe(mode);
      }
    });

    it("defaults to chat for unknown or non-string input", () => {
      expect(resolveSkinMode("not-a-mode")).toBe("chat");
      expect(resolveSkinMode(undefined)).toBe("chat");
      expect(resolveSkinMode(null)).toBe("chat");
      expect(resolveSkinMode(42)).toBe("chat");
    });
  });

  describe("resolveSkinThemeMode", () => {
    it('returns "dark" only for the literal string "dark"', () => {
      expect(resolveSkinThemeMode("dark")).toBe("dark");
    });

    it('defaults to "light" for anything else', () => {
      expect(resolveSkinThemeMode("light")).toBe("light");
      expect(resolveSkinThemeMode("other")).toBe("light");
      expect(resolveSkinThemeMode(undefined)).toBe("light");
      expect(resolveSkinThemeMode(null)).toBe("light");
    });
  });

  describe("checkCssBraceBalance", () => {
    it("reports balanced for well-formed CSS", () => {
      const result = checkCssBraceBalance("html { color: red; } .a { b: c; }");
      expect(result).toEqual({ balanced: true, finalDepth: 0, minDepth: 0 });
    });

    it("detects an unclosed brace", () => {
      const result = checkCssBraceBalance("html { color: red;");
      expect(result.balanced).toBe(false);
      expect(result.finalDepth).toBe(1);
    });

    it("detects a stray closing brace", () => {
      const result = checkCssBraceBalance("html { color: red; } }");
      expect(result.balanced).toBe(false);
      expect(result.minDepth).toBeLessThan(0);
    });

    it("keeps the lowest depth when later opening braces restore the count", () => {
      const css = '.a { content: "}"; } } /* } */ } .b { .c {';
      expect(checkCssBraceBalance(css)).toStrictEqual({
        balanced: false,
        finalDepth: 0,
        minDepth: -2,
      });
    });

    it.each([
      String.raw`.item\}\{-large { color: red; }`,
      String.raw`.item\7d\7b-large { color: red; }`,
      String.raw`.item\\\} { color: red; }`,
    ])("ignores escaped selector braces in %s", (css) => {
      expect(checkCssBraceBalance(css)).toStrictEqual({
        balanced: true,
        finalDepth: 0,
        minDepth: 0,
      });
    });

    it("counts a real block opening after an escaped backslash", () => {
      expect(checkCssBraceBalance(String.raw`.item\\{ color: red;`)).toStrictEqual({
        balanced: false,
        finalDepth: 1,
        minDepth: 0,
      });
    });

    it("ignores braces inside comments and quoted strings", () => {
      const result = checkCssBraceBalance(
        '/* unbalanced { comment */ .a { content: "{"; color: red; }',
      );
      expect(result.balanced).toBe(true);
    });
  });

  describe("auditSkinCssInvariants", () => {
    it("rejects a stray closing brace even if the final depth is zero", () => {
      expect(auditSkinCssInvariants("} .a {").balanced).toBe(false);
    });

    it("flags !important, light-dark(), and forbidden JS globals", () => {
      const audit = auditSkinCssInvariants(
        ".a { color: red !important; background: light-dark(white, black); } /* MutationObserver window.__foo */",
      );
      expect(audit.importantCount).toBe(1);
      expect(audit.lightDarkCount).toBe(1);
      expect(audit.forbiddenGlobalCount).toBe(2);
    });

    it("counts @keyframes and detects mode + dark selectors", () => {
      const audit = auditSkinCssInvariants(
        '@keyframes spin { from { opacity: 0; } to { opacity: 1; } } html[data-laolao-mode="chat"] {} html[data-pinkie-night] {}',
      );
      expect(audit.keyframeCount).toBe(1);
      expect(audit.modes).toEqual(["chat"]);
      expect(audit.hasDarkThemeSelector).toBe(true);
      expect(audit.balanced).toBe(true);
    });

    it("reports zero counts and no modes for CSS with none of these patterns", () => {
      const audit = auditSkinCssInvariants(".a { color: red; }");
      expect(audit.importantCount).toBe(0);
      expect(audit.lightDarkCount).toBe(0);
      expect(audit.forbiddenGlobalCount).toBe(0);
      expect(audit.keyframeCount).toBe(0);
      expect(audit.modes).toEqual([]);
      expect(audit.hasDarkThemeSelector).toBe(false);
    });
  });
});

describe("migrated skin stylesheets", () => {
  const files = [
    { name: "skin-theme.css", minLines: 5300, minKeyframes: 81 },
    { name: "skin-ui-subtraction.css", minLines: 440, minKeyframes: 0 },
    { name: "skin-redesign.css", minLines: 310, minKeyframes: 8 },
  ] as const;

  for (const file of files) {
    describe(file.name, () => {
      const css = readStyle(file.name);

      it("is non-empty and meets the minimum expected line count", () => {
        expect(css.length).toBeGreaterThan(0);
        const lineCount = css.split("\n").length;
        expect(lineCount).toBeGreaterThan(file.minLines);
      });

      it("has balanced braces", () => {
        expect(checkCssBraceBalance(css).balanced).toBe(true);
      });

      it("contains zero !important declarations", () => {
        expect(auditSkinCssInvariants(css).importantCount).toBe(0);
      });

      it("contains zero light-dark() occurrences", () => {
        expect(auditSkinCssInvariants(css).lightDarkCount).toBe(0);
      });

      it("contains zero MutationObserver / window.__ occurrences", () => {
        expect(auditSkinCssInvariants(css).forbiddenGlobalCount).toBe(0);
      });

      it(`has at least ${file.minKeyframes} @keyframes block(s)`, () => {
        expect(auditSkinCssInvariants(css).keyframeCount).toBeGreaterThanOrEqual(file.minKeyframes);
      });
    });
  }

  it("preserves all six skin modes across the trio combined", () => {
    const combined = files.map((f) => readStyle(f.name)).join("\n");
    const audit = auditSkinCssInvariants(combined);
    expect(audit.modes.toSorted()).toEqual([...SKIN_MODES].toSorted());
  });

  it('preserves explicit [data-theme-mode="dark"] and [data-pinkie-night] selectors across the trio', () => {
    const combined = files.map((f) => readStyle(f.name)).join("\n");
    expect(auditSkinCssInvariants(combined).hasDarkThemeSelector).toBe(true);
    expect(combined).toContain('data-theme-mode="dark"');
    expect(combined).toContain("data-pinkie-night");
  });

  it("is not imported by ui/src/styles.css (C7 baseline untouched)", () => {
    const stylesCss = readStylesCss();
    expect(stylesCss).not.toContain("skin-theme.css");
    expect(stylesCss).not.toContain("skin-ui-subtraction.css");
    expect(stylesCss).not.toContain("skin-redesign.css");
  });
});
