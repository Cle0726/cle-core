import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// Pure WCAG 2.x relative-luminance / contrast-ratio helpers, duplicated
// deliberately from contrast-contract.test.ts rather than imported -- this
// file stays dependency-free and must keep working even if that file's
// internals change shape.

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

// --- CSS block extraction --------------------------------------------------
//
// Same brace-depth scanning approach as contrast-contract.test.ts, so the
// contract reflects exactly what ships in the file, not a hand-copied
// snapshot that can silently drift.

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
const a11yCss = readFileSync(join(herePath, "theme-accessibility.css"), "utf8");

// --- Base surface tokens (from tokens.css, untouched by this overlay) ----

const tokensLightBase = onlyHexValues(parseCustomProperties(extractBlockBody(tokensCss, ":root {").body));
const tokensDarkBase = onlyHexValues(
  parseCustomProperties(extractBlockBody(tokensCss, ':root[data-theme="dark"] {').body),
);

const lightSurfaces = {
  bg: tokensLightBase["--metre-bg"]!,
  surface: tokensLightBase["--metre-surface"]!,
  card: tokensLightBase["--metre-card"]!,
};
const darkSurfaces = {
  bg: tokensDarkBase["--metre-bg"]!,
  surface: tokensDarkBase["--metre-surface"]!,
  card: tokensDarkBase["--metre-card"]!,
};

// --- High-contrast overrides: data-attribute path --------------------------

const attrLightHc = onlyHexValues(
  parseCustomProperties(extractBlockBody(a11yCss, ':root[data-contrast="high"] {').body),
);
const attrDarkHc = onlyHexValues(
  parseCustomProperties(extractBlockBody(a11yCss, ':root[data-contrast="high"][data-theme="dark"] {').body),
);

// --- High-contrast overrides: OS media-query path ---------------------------

const mediaContrastMarker = "@media (prefers-contrast: more) {";
const mediaContrastStart = a11yCss.indexOf(mediaContrastMarker);
if (mediaContrastStart === -1) {
  throw new Error("theme-accessibility.css is missing the prefers-contrast: more fallback block");
}
const { body: mediaContrastBody } = extractBlockBody(a11yCss, mediaContrastMarker, mediaContrastStart);
const mediaLightHc = onlyHexValues(parseCustomProperties(extractBlockBody(mediaContrastBody, ":root {").body));
const mediaDarkHc = onlyHexValues(
  parseCustomProperties(extractBlockBody(mediaContrastBody, ':root[data-theme="dark"] {').body),
);

// --- Contract thresholds ----------------------------------------------------
//
// 正文 (body text) >= 7:1 (WCAG AAA, PR-5's own stated bar), 边框/次要控件
// (border / muted / accent / focus ring) >= 4.5:1. Checked against every
// surface the token actually paints on in the live UI.

const BODY_TEXT_AAA_MIN = 7;
const SECONDARY_MIN = 4.5;

interface HcTheme {
  readonly name: string;
  readonly vars: Record<string, string>;
  readonly surfaces: Record<string, string>;
}

const hcThemes: readonly HcTheme[] = [
  { name: "light [data-contrast=high]", vars: attrLightHc, surfaces: lightSurfaces },
  { name: "dark [data-contrast=high]", vars: attrDarkHc, surfaces: darkSurfaces },
  { name: "light (prefers-contrast: more)", vars: mediaLightHc, surfaces: lightSurfaces },
  { name: "dark (prefers-contrast: more)", vars: mediaDarkHc, surfaces: darkSurfaces },
];

describe("theme-accessibility.css default focus ring color", () => {
  const css = a11yCss.replace(/\/\*[\s\S]*?\*\//g, "");

  it("binds the base ring to the current theme accent", () => {
    const defaults = parseCustomProperties(extractBlockBody(css, ":root {").body);
    expect(defaults["--metre-focus-ring"]).toMatch(/^var\(\s*--metre-accent\s*\)$/);
  });

  it("uses the ring token for the global :focus-visible outline color", () => {
    // A later shorthand or color longhand can undo a correct earlier reference.
    // A component-specific selector or an outline-offset is not a color source.
    const colors = [...css.matchAll(/(?:^|})\s*:focus-visible\s*\{([^{}]*)/g)]
      .flatMap((rule) => rule[1]!.split(";"))
      .filter((declaration) => /^\s*outline(?:-color)?\s*:/i.test(declaration));
    expect(colors.at(-1) ?? "").toMatch(/[:\s]var\(\s*--metre-focus-ring\s*\)(?:\s|$)/);
  });

  it.each([
    { name: "light", vars: tokensLightBase },
    { name: "dark", vars: tokensDarkBase },
  ])("$name: the default ring meets the 4.5:1 secondary color target", ({ vars }) => {
    // The base alias above resolves against each theme, not its high-contrast overrides.
    const ring = vars["--metre-accent"]!;
    for (const surface of [
      "--metre-bg",
      "--metre-surface",
      "--metre-card",
      "--metre-sidebar",
      "--metre-sidebar-hover",
      "--metre-sidebar-active",
      "--metre-accent-soft",
    ]) {
      expect(contrastRatio(ring, vars[surface]!), surface).toBeGreaterThanOrEqual(SECONDARY_MIN);
    }
  });
});

describe("theme-accessibility.css high-contrast overrides meet WCAG AAA", () => {
  it.each(hcThemes)("$name: body text (--metre-text) >= 7:1 on every surface", ({ vars, surfaces }) => {
    for (const surface of Object.values(surfaces)) {
      expect(contrastRatio(vars["--metre-text"]!, surface)).toBeGreaterThanOrEqual(BODY_TEXT_AAA_MIN);
    }
  });

  it.each(hcThemes)("$name: secondary text (--metre-muted) >= 4.5:1 on every surface", ({ vars, surfaces }) => {
    for (const surface of Object.values(surfaces)) {
      expect(contrastRatio(vars["--metre-muted"]!, surface)).toBeGreaterThanOrEqual(SECONDARY_MIN);
    }
  });

  it.each(hcThemes)("$name: border (--metre-border) >= 4.5:1 on every surface", ({ vars, surfaces }) => {
    for (const surface of Object.values(surfaces)) {
      expect(contrastRatio(vars["--metre-border"]!, surface)).toBeGreaterThanOrEqual(SECONDARY_MIN);
    }
  });

  it.each(hcThemes)("$name: accent / focus ring (--metre-accent) >= 4.5:1 on every surface", ({ vars, surfaces }) => {
    for (const surface of Object.values(surfaces)) {
      expect(contrastRatio(vars["--metre-accent"]!, surface)).toBeGreaterThanOrEqual(SECONDARY_MIN);
    }
  });

  it("the data-attribute override and the OS media-query override agree exactly (light)", () => {
    expect(mediaLightHc).toEqual(attrLightHc);
  });

  it("the data-attribute override and the OS media-query override agree exactly (dark)", () => {
    expect(mediaDarkHc).toEqual(attrDarkHc);
  });

  it("--metre-focus-ring tracks --metre-accent in every high-contrast variant", () => {
    for (const theme of hcThemes) {
      expect(theme.vars["--metre-focus-ring"]!).toBe(theme.vars["--metre-accent"]!);
    }
  });
});

describe("theme-accessibility.css reduced-motion overrides", () => {
  it("defines both the explicit data-attribute and the OS-level media query", () => {
    expect(a11yCss).toMatch(/:root\[data-reduced-motion="1"\]/);
    expect(a11yCss).toMatch(/@media \(prefers-reduced-motion:\s*reduce\)/);
  });

  it("flattens every duration token under the data-attribute trigger", () => {
    const { body } = extractBlockBody(a11yCss, ':root[data-reduced-motion="1"] {');
    const flattened = parseCustomProperties(body);
    for (const name of ["--motion-instant", "--motion-fast", "--motion-base", "--motion-slow"]) {
      expect(flattened[name]).toBe("0.01ms");
    }
    expect(flattened["--motion-shift"]).toBe("0px");
  });

  it("flattens every duration token under the OS media-query trigger", () => {
    const mediaMarker = "@media (prefers-reduced-motion: reduce) {";
    const markerIndex = a11yCss.indexOf(mediaMarker);
    expect(markerIndex).toBeGreaterThan(-1);
    const { body: mediaBody } = extractBlockBody(a11yCss, mediaMarker, markerIndex);
    const { body: rootBody } = extractBlockBody(mediaBody, ":root {");
    const flattened = parseCustomProperties(rootBody);
    for (const name of ["--motion-instant", "--motion-fast", "--motion-base", "--motion-slow"]) {
      expect(flattened[name]).toBe("0.01ms");
    }
    expect(flattened["--motion-shift"]).toBe("0px");
  });

  it("never declares a static fractional opacity that could strand an element mid-fade", () => {
    expect(a11yCss).not.toMatch(/opacity:\s*0\.\d+/);
  });

  it("forces .metre-fade / .metre-slide to their resting state under both reduced-motion triggers", () => {
    const occurrences = a11yCss.match(/opacity:\s*1;/g) ?? [];
    const transformNoneOccurrences = a11yCss.match(/transform:\s*none;/g) ?? [];
    // One rule block for the data-attribute trigger, one for the media query.
    expect(occurrences.length).toBeGreaterThanOrEqual(2);
    expect(transformNoneOccurrences.length).toBeGreaterThanOrEqual(2);
  });
});

describe("theme-accessibility.css stays free of !important and third-party brand names", () => {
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

  it("contains zero !important declarations", () => {
    expect(a11yCss).not.toMatch(/!important/);
  });

  it("names no third-party AI brand", () => {
    const haystack = a11yCss.toLowerCase();
    for (const word of BRAND_WORDS) {
      expect(haystack).not.toContain(word);
    }
  });

  it("does not redefine any token already owned by tokens.css or motion.css", () => {
    // This overlay may only add --metre-border / --metre-focus-ring as new
    // tokens and override existing color/motion tokens inside gated
    // selectors ([data-contrast=high], [data-reduced-motion=1], and their
    // matching @media blocks) -- it must never touch :root's unconditional
    // base declaration block, which stays tokens.css's exclusive territory.
    const unconditionalRoot = extractBlockBody(a11yCss, ":root {", 0);
    const unconditionalVars = Object.keys(parseCustomProperties(unconditionalRoot.body));
    expect(unconditionalVars.toSorted()).toEqual(["--metre-border", "--metre-focus-ring"]);
  });
});
