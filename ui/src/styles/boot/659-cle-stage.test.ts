// Focus-dim contrast guardrail: while a run is live, the finished groups before
// the focus recede by swapping text tokens to --cle-dim-*, never by opacity
// (opacity 0.3 left night body text at ~2.4:1). Every dim colour must keep
// WCAG AA (4.5:1) on each surface it can sit on, by day and by night.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const strip = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, "");
const css = strip(readFileSync(join(import.meta.dirname, "659-cle-stage.css"), "utf8"));
const base = strip(readFileSync(join(import.meta.dirname, "..", "base.css"), "utf8"));

function block(source: string, selector: string): string {
  const start = source.indexOf(`${selector} {`);
  expect(start, selector).toBeGreaterThanOrEqual(0);
  return source.slice(start, source.indexOf("}", start));
}

function token(body: string, name: string): string {
  const match = body.match(new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})\\s*;`));
  expect(match, name).not.toBeNull();
  return match![1];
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

describe("card → line overrides", () => {
  // Day: laolao-process-card.css .pinkie-process (0,1,0) comes later; night: laolao-night.css
  // html[data-pinkie-night]:not(#_n) .pinkie-process … !important. Without the 3-ID prefix and
  // !important the framed card comes back with rows at padding 0, i.e. text on the border.
  const prefix = "html:not(#p1):not(#p2):not(#p3) ";
  const cases: ReadonlyArray<readonly [string, readonly string[]]> = [
    [
      ".pinkie-process",
      ["background", "box-shadow", "border", "padding", "margin", "border-radius"],
    ],
    [
      ".pinkie-process > .pinkie-process__summary",
      ["display", "padding", "background", "box-shadow", "border", "color"],
    ],
  ];
  it.each(cases)("%s keeps the legacy prefix and !important", (selector, props) => {
    const body = block(css, `${prefix}${selector}`);
    for (const prop of props) {
      expect(body, prop).toMatch(new RegExp(`(?:^|[;{\\s])${prop}\\s*:[^;]*!important`));
    }
  });
});
