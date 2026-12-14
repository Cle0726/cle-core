// Focus-dim contrast guardrail: while a run is live, the finished groups before
// the focus recede by swapping text tokens to --cle-dim-*, never by opacity
// (opacity 0.3 left night body text at ~2.4:1). Every dim colour must keep
// WCAG AA (4.5:1) on each surface it can sit on, by day and by night.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const strip = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, "");
const css = strip(readFileSync(join(import.meta.dirname, "cle-stage.css"), "utf8"));
const base = strip(readFileSync(join(import.meta.dirname, "base.css"), "utf8"));

function block(source: string, selector: string): string {
  const start = source.indexOf(`${selector} {`);
  expect(start, selector).toBeGreaterThanOrEqual(0);
  return source.slice(start, source.indexOf("}", start));
}

function token(body: string, name: string): string {
  // block() includes the opening brace. These flat theme declarations have equal priority.
  let value = "";
  for (const declaration of body.slice(body.indexOf("{") + 1).split(";")) {
    const colon = declaration.indexOf(":");
    if (colon > 0 && declaration.slice(0, colon).trim() === name) {
      value = declaration.slice(colon + 1).trim();
    }
  }
  if (!/^#[0-9a-fA-F]{6}$/.test(value)) {
    throw new Error(`Expected a six-digit hex colour for ${name}`);
  }
  return value;
}

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

const SURFACES = ["--bg", "--bg-accent", "--bg-elevated", "--card"];
// Pinkie skin surfaces (tool-row ring colour = rendered chat backdrop, settings panel tint).
const SKIN_DAY = ["#fbf6f9", "#fff0f7"];
const SKIN_NIGHT = ["#221b26"];

const themes = [
  {
    name: "day",
    stage: block(css, ':root,\n:root[data-theme-mode="light"]'),
    surfaces: [
      ...SURFACES.map((name) => token(block(base, ':root[data-theme-mode="light"]'), name)),
      ...SKIN_DAY,
    ],
  },
  {
    name: "night",
    stage: block(css, ':root[data-theme-mode="dark"],\n:root[data-pinkie-night]'),
    surfaces: [...SURFACES.map((name) => token(block(base, ":root"), name)), ...SKIN_NIGHT],
  },
];

describe("cle-stage colour samples", () => {
  it("matches the complete, case-sensitive property name", () => {
    const body = block(":root { --other--bg: #111111; --bg: #AbCdEf; --BG: #222222; }", ":root");
    expect(token(body, "--bg")).toBe("#AbCdEf");
  });

  it("uses the final declaration for contrast, even without a trailing semicolon", () => {
    const body = block(":root { --cle-dim-fg: #a7a0ab; --cle-dim-fg : #161920 }", ":root");
    expect(token(body, "--cle-dim-fg")).toBe("#161920");
  });

  it("rejects an unsupported final value instead of sampling stale hex", () => {
    const body = block(":root { --bg: #111111; --bg: var(--panel); }", ":root");
    expect(() => token(body, "--bg")).toThrow(/--bg/);
  });
});

describe("cle-stage focus dim", () => {
  const dimStart = css.indexOf(".chat-thread-inner:has(> [data-cle-focus])");
  const dimRule = css.slice(dimStart, css.indexOf("}", dimStart));

  it("recedes by colour tokens, not opacity, and lets hover restore", () => {
    expect(dimStart).toBeGreaterThan(0);
    expect(dimRule).not.toMatch(/opacity/);
    expect(dimRule).toContain(":not(:hover)");
    for (const name of ["--text", "--chat-text", "--muted", "--cle-fg", "--cle-mute"]) {
      expect(dimRule).toMatch(new RegExp(`${name}:\\s*var\\(--cle-dim-(fg|mute)\\)`));
    }
  });

  for (const theme of themes) {
    it(`keeps dim text at WCAG AA on every ${theme.name} surface`, () => {
      for (const name of ["--cle-dim-fg", "--cle-dim-mute"]) {
        const colour = token(theme.stage, name);
        for (const surface of theme.surfaces) {
          expect(
            contrast(colour, surface),
            `${name} ${colour} on ${surface}`,
          ).toBeGreaterThanOrEqual(4.5);
        }
      }
    });
  }
});
