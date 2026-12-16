import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// Pure WCAG 2.x relative-luminance / contrast-ratio helpers. No DOM, no
// external color libraries -- this file is the single source of truth for
// "is this token pair readable" and must stay dependency-free.

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace("#", "");
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  return [r, g, b];
}

function srgbChannelToLinear(channel: number): number {
  const c = channel / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function relativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex);
  const [lr, lg, lb] = [srgbChannelToLinear(r), srgbChannelToLinear(g), srgbChannelToLinear(b)];
  return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
}

function contrastRatio(hexA: string, hexB: string): number {
  const la = relativeLuminance(hexA);
  const lb = relativeLuminance(hexB);
  const lighter = Math.max(la, lb);
  const darker = Math.min(la, lb);
  return (lighter + 0.05) / (darker + 0.05);
}

// --- tokens.css / motion.css block extraction -----------------------------
//
// Parses the literal custom-property declarations out of specific CSS
// blocks by brace-depth scanning, so the contract reflects exactly what
// ships -- not a hand-copied snapshot that can silently drift from the file.

function extractBlockBody(css: string, selectorLiteral: string, fromIndex = 0): { body: string; end: number } {
  const selectorIndex = css.indexOf(selectorLiteral, fromIndex);
  if (selectorIndex === -1) {
    throw new Error(`selector not found: ${selectorLiteral}`);
  }
  const openBrace = css.indexOf("{", selectorIndex);
  if (openBrace === -1) {
    throw new Error(`no opening brace for selector: ${selectorLiteral}`);
  }
  let depth = 0;
  let i = openBrace;
  for (; i < css.length; i += 1) {
    if (css[i] === "{") {
      depth += 1;
    } else if (css[i] === "}") {
      depth -= 1;
      if (depth === 0) {
        break;
      }
    }
  }
  return { body: css.slice(openBrace + 1, i), end: i + 1 };
}

function parseCustomProperties(block: string): Record<string, string> {
  const vars: Record<string, string> = {};
  const re = /(--[a-z0-9-]+)\s*:\s*([^;]+);/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(block)) !== null) {
    vars[match[1]!] = match[2]!.trim();
  }
  return vars;
}

function onlyHexValues(vars: Record<string, string>): Record<string, string> {
  const hexOnly: Record<string, string> = {};
  for (const [name, value] of Object.entries(vars)) {
    if (/^#[0-9a-f]{6}$/i.test(value)) {
      hexOnly[name] = value.toLowerCase();
    }
  }
  return hexOnly;
}

const herePath = dirname(fileURLToPath(import.meta.url));
const tokensCss = readFileSync(join(herePath, "tokens.css"), "utf8");
const motionCss = readFileSync(join(herePath, "motion.css"), "utf8");

// Base (non-media) blocks, in file order: :root { } then :root[data-theme="dark"] { }.
const mediaMarker = "@media (prefers-contrast: more)";
const mediaStart = tokensCss.indexOf(mediaMarker);
if (mediaStart === -1) {
  throw new Error("tokens.css is missing the required prefers-contrast: more fallback block");
}
const beforeMedia = tokensCss.slice(0, mediaStart);
const { body: mediaBody } = extractBlockBody(tokensCss, mediaMarker, mediaStart);

const lightBase = onlyHexValues(parseCustomProperties(extractBlockBody(beforeMedia, ":root {").body));
const darkBase = onlyHexValues(
  parseCustomProperties(extractBlockBody(beforeMedia, ':root[data-theme="dark"] {').body),
);
const lightHcOverride = onlyHexValues(parseCustomProperties(extractBlockBody(mediaBody, ":root {").body));
const darkHcOverride = onlyHexValues(
  parseCustomProperties(extractBlockBody(mediaBody, ':root[data-theme="dark"] {').body),
);

const lightHc = { ...lightBase, ...lightHcOverride };
const darkHc = { ...darkBase, ...darkHcOverride };

// --- Contract thresholds ---------------------------------------------------
//
// 正文 (body text) >= 4.5:1, 侧栏弱化字 (sidebar secondary text) >= 4.7:1,
// 边框 (visible component border) >= 3:1. Checked against every background
// surface the token is actually painted on in the live UI.

const BODY_TEXT_MIN = 4.5;
const SIDEBAR_MUTED_MIN = 4.7;
const BORDER_MIN = 3;

interface ThemeTokens {
  readonly name: string;
  readonly vars: Record<string, string>;
}

const themes: readonly ThemeTokens[] = [
  { name: "light", vars: lightBase },
  { name: "dark", vars: darkBase },
  { name: "light (prefers-contrast: more)", vars: lightHc },
  { name: "dark (prefers-contrast: more)", vars: darkHc },
];

describe("metre-web design tokens meet the WCAG contrast contract", () => {
  it.each(themes)("$name: body text (--metre-text) on every surface >= 4.5:1", ({ vars }) => {
    for (const surface of ["--metre-bg", "--metre-surface", "--metre-card"]) {
      const ratio = contrastRatio(vars["--metre-text"]!, vars[surface]!);
      expect(ratio).toBeGreaterThanOrEqual(BODY_TEXT_MIN);
    }
  });

  it.each(themes)("$name: secondary text (--metre-muted) on every surface >= 4.5:1", ({ vars }) => {
    for (const surface of [
      "--metre-bg",
      "--metre-surface",
      "--metre-card",
      "--metre-sidebar",
      "--metre-sidebar-active",
      "--metre-accent-soft",
    ]) {
      const ratio = contrastRatio(vars["--metre-muted"]!, vars[surface]!);
      expect(ratio).toBeGreaterThanOrEqual(BODY_TEXT_MIN);
    }
  });

  it.each(themes)("$name: sidebar secondary text (--metre-sidebar-muted) >= 4.7:1", ({ vars }) => {
    for (const surface of ["--metre-sidebar", "--metre-sidebar-hover", "--metre-sidebar-active"]) {
      const ratio = contrastRatio(vars["--metre-sidebar-muted"]!, vars[surface]!);
      expect(ratio).toBeGreaterThanOrEqual(SIDEBAR_MUTED_MIN);
    }
  });

  it.each(themes)("$name: component border (--metre-line-strong) >= 3:1", ({ vars }) => {
    for (const surface of ["--metre-bg", "--metre-surface", "--metre-card"]) {
      const ratio = contrastRatio(vars["--metre-line-strong"]!, vars[surface]!);
      expect(ratio).toBeGreaterThanOrEqual(BORDER_MIN);
    }
  });

  it.each([
    { name: "light", selector: ':root[data-contrast="high"] {', base: lightBase, system: lightHc },
    { name: "dark", selector: ':root[data-contrast="high"][data-theme="dark"] {', base: darkBase, system: darkHc },
  ])("$name: the in-app contrast switch strengthens both lines just like the OS", ({ selector, base, system }) => {
    const manual = onlyHexValues(parseCustomProperties(extractBlockBody(beforeMedia, selector).body));
    for (const token of ["--metre-line", "--metre-line-strong"]) {
      expect(manual[token]).toBe(system[token]);
      for (const surface of ["--metre-bg", "--metre-surface", "--metre-card"]) {
        const bg = base[surface]!;
        expect(contrastRatio(manual[token]!, bg)).toBeGreaterThan(contrastRatio(base[token]!, bg));
      }
    }
  });

  it.each([
    { name: "light", vars: lightBase },
    { name: "dark", vars: darkBase },
  ])("$name: diff-panel add/del/danger tokens (--metre-v2/--metre-v4/--metre-danger) on active/surface >= 4.5:1", ({ vars }) => {
    for (const fg of ["--metre-v2", "--metre-v4", "--metre-danger"]) {
      for (const surface of ["--metre-bg", "--metre-surface", "--metre-sidebar", "--metre-sidebar-active"]) {
        const ratio = contrastRatio(vars[fg]!, vars[surface]!);
        expect(ratio).toBeGreaterThanOrEqual(BODY_TEXT_MIN);
      }
    }
  });

  it.each([
    { name: "light", vars: lightBase },
    { name: "dark", vars: darkBase },
  ])("$name: accent text/fill readable on --metre-accent-soft >= 4.5:1", ({ vars }) => {
    const soft = vars["--metre-accent-soft"]!;
    const accentRatio = contrastRatio(vars["--metre-accent"]!, soft);
    expect(accentRatio).toBeGreaterThanOrEqual(BODY_TEXT_MIN);
    const textRatio = contrastRatio(vars["--metre-text"]!, soft);
    expect(textRatio).toBeGreaterThanOrEqual(BODY_TEXT_MIN);
  });

  it("--metre-accent-soft is a precomposed solid color, never a transparent rgba()", () => {
    expect(tokensCss).not.toMatch(/--metre-accent-soft:\s*rgba\(/);
    expect(lightBase["--metre-accent-soft"]).toMatch(/^#[0-9a-f]{6}$/);
    expect(darkBase["--metre-accent-soft"]).toMatch(/^#[0-9a-f]{6}$/);
  });

  it("high-contrast overrides never weaken the normal-mode ratio", () => {
    const pairs: ReadonlyArray<readonly [string, Record<string, string>, Record<string, string>]> = [
      ["light", lightBase, lightHc],
      ["dark", darkBase, darkHc],
    ];
    for (const [, base, hc] of pairs) {
      const mutedBase = contrastRatio(base["--metre-muted"]!, base["--metre-bg"]!);
      const mutedHc = contrastRatio(hc["--metre-muted"]!, hc["--metre-bg"]!);
      expect(mutedHc).toBeGreaterThanOrEqual(mutedBase);

      const lineBase = contrastRatio(base["--metre-line-strong"]!, base["--metre-bg"]!);
      const lineHc = contrastRatio(hc["--metre-line-strong"]!, hc["--metre-bg"]!);
      expect(lineHc).toBeGreaterThanOrEqual(lineBase);
    }
  });
});

describe("motion.css reduced-motion contract", () => {
  it("defines the OS-level prefers-reduced-motion fallback", () => {
    expect(motionCss).toMatch(/@media \(prefers-reduced-motion:\s*reduce\)/);
  });

  it("zeroes every duration and shift token under reduced motion", () => {
    const { body } = extractBlockBody(
      motionCss,
      "@media (prefers-reduced-motion: reduce) {",
    );
    const { body: rootBody } = extractBlockBody(body, ":root {");
    const zeroed = parseCustomProperties(rootBody);
    for (const name of ["--motion-instant", "--motion-fast", "--motion-base", "--motion-slow"]) {
      expect(zeroed[name]).toBe("0s");
    }
    expect(zeroed["--motion-shift"]).toBe("0px");
  });

  it("never declares a static fractional opacity that could strand an element mid-fade", () => {
    // Transitions may animate *through* intermediate opacity values at
    // runtime, but no rule may declare one as its resting value -- that is
    // exactly the "stuck half-transparent" bug this contract guards against.
    expect(motionCss).not.toMatch(/opacity:\s*0\.\d+/);
  });
});

describe("metre-web styles stay free of !important and third-party brand names", () => {
  const BRAND_WORDS = [
    "claude",
    "anthropic",
    "openai",
    "chatgpt",
    "gpt-",
    "gemini",
    "deepseek",
    "llama",
    "mistral",
    "cohere",
    "copilot",
    "antigravity",
  ];

  it("tokens.css and motion.css contain zero !important declarations", () => {
    expect(tokensCss).not.toMatch(/!important/);
    expect(motionCss).not.toMatch(/!important/);
  });

  it("tokens.css and motion.css name no third-party AI brand", () => {
    const haystack = `${tokensCss}\n${motionCss}`.toLowerCase();
    for (const word of BRAND_WORDS) {
      expect(haystack).not.toContain(word);
    }
  });
});
