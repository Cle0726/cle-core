// Secondary grey text >= 4.5:1: the composer placeholder (Pinkie and Metre),
// Metre 「Rest」 and the Metre sidebar 「刚刚」, day and night. Backgrounds are the
// pixels behind each text on main's pr-shots (and the Metre side tokens).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(join(import.meta.dirname, "020-muted-contrast.css"), "utf8");
const body = css.replace(/\/\*[\s\S]*?\*\//g, "");

type Rgb = [number, number, number];
const rgb = (hex: string): Rgb => {
  const s = hex.replace("#", "");
  return [0, 2, 4].map((i) => Number.parseInt(s.slice(i, i + 2), 16)) as Rgb;
};
const lum = ([r, g, b]: Rgb): number => {
  const ch = (v: number) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b);
};
const over = (fg: Rgb, bg: Rgb, alpha: number): Rgb =>
  fg.map((v, i) => Math.round(bg[i] + (v - bg[i]) * alpha)) as Rgb;
const ratio = (a: Rgb, b: Rgb): number => {
  const [hi, lo] = [lum(a), lum(b)].toSorted((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

function rules(): Array<{ selector: string; decls: Record<string, string> }> {
  const inner = /@media not \(prefers-contrast: more\)\s*\{([\s\S]*)\}\s*$/.exec(body)?.[1] ?? "";
  return [...inner.matchAll(/([^{}]+)\{([^}]*)\}/g)].map((m) => ({
    selector: m[1].replace(/\s+/g, " ").trim(),
    decls: Object.fromEntries(
      m[2]
        .split(";")
        .map((d) => d.trim())
        .filter(Boolean)
        .map((d) => {
          const at = d.indexOf(":");
          return [d.slice(0, at).trim(), d.slice(at + 1).trim()];
        }),
    ),
  }));
}

function token(selectorEnd: string, night: boolean, name: string): string {
  const hit = rules().find(
    (r) =>
      r.selector.endsWith(selectorEnd) &&
      /data-pinkie-night/.test(r.selector) === night &&
      name in r.decls,
  );
  expect(hit, `${selectorEnd} ${night ? "night" : "day"} ${name}`).toBeDefined();
  return hit!.decls[name];
}

const METRE_DAY_INPUT = ["#ffffff", "#f7f6f3"];
const METRE_NIGHT_INPUT = ["#232321", "#151514", "#292927"];
const METRE_DAY_SIDE = ["#f0efeb", "#e8e9ed", "#e4e2dc"];
// Skin stylesheet's day --metre-side-muted (see metre-contrast.css).
const METRE_DAY_SIDE_MUTED = "#66625a";
const METRE_NIGHT_SIDE = ["#111110", "#1c1c1b", "#292927"];
const PINKIE_NIGHT_INPUT = ["#281e2d", "#2c2232", "#241b29"];

function worst(fg: string, bgs: string[], alpha = 1): number {
  return Math.min(...bgs.map((bg) => ratio(over(rgb(fg), rgb(bg), alpha), rgb(bg))));
}

describe("muted text contrast tokens", () => {
  it("lives entirely inside @media not (prefers-contrast: more)", () => {
    expect(body.trim()).toMatch(/^@media not \(prefers-contrast: more\)\s*\{[\s\S]*\}$/);
    expect(rules().length).toBeGreaterThan(0);
  });

  it("only sets custom properties, except the one Pinkie night placeholder rule", () => {
    const colored = rules().filter((r) => Object.keys(r.decls).some((p) => !p.startsWith("--")));
    expect(colored).toHaveLength(1);
    expect(colored[0].selector).toMatch(
      /^html\[data-pinkie-night\]:not\(\[data-laolao-mode="metre"\]\)/,
    );
    expect(colored[0].selector).toMatch(/textarea::placeholder$/);
    expect(colored[0].decls).toEqual({ color: "var(--fog-muted) !important" });
  });

  it("the Pinkie night placeholder rule outranks laolao-night.css (1 id)", () => {
    const sel = rules().find((r) => r.selector.endsWith("::placeholder"))!.selector;
    expect((sel.match(/:not\(#/g) ?? []).length).toBeGreaterThan(1);
  });

  it("Metre placeholder (painted at opacity .85) >= 4.5:1, day and night", () => {
    expect(
      worst(token("textarea", false, "--metre-muted"), METRE_DAY_INPUT, 0.85),
    ).toBeGreaterThanOrEqual(4.5);
    expect(
      worst(token("textarea", true, "--metre-muted"), METRE_NIGHT_INPUT, 0.85),
    ).toBeGreaterThanOrEqual(4.5);
  });

  it("Metre 「Rest」 >= 4.5:1, day and night", () => {
    expect(
      worst(token(".pk-stash__btn", false, "--metre-muted"), METRE_DAY_INPUT),
    ).toBeGreaterThanOrEqual(4.5);
    expect(
      worst(token(".pk-stash__btn", true, "--metre-muted"), METRE_NIGHT_INPUT),
    ).toBeGreaterThanOrEqual(4.5);
  });

  it("Metre sidebar 「刚刚」 >= 4.5:1 on every sidebar row, day and night", () => {
    // Day keeps the skin's root token (#66625a, worst row 4.69): no element-level
    // override, so super-pinkie's root --metre-side-muted negative control still bites.
    expect(
      rules().filter(
        (r) => r.selector.endsWith(".pinkie-session-time") && !/data-pinkie-night/.test(r.selector),
      ),
    ).toEqual([]);
    expect(worst(METRE_DAY_SIDE_MUTED, METRE_DAY_SIDE)).toBeGreaterThanOrEqual(4.5);
    expect(
      worst(token(".pinkie-session-time", true, "--metre-side-muted"), METRE_NIGHT_SIDE),
    ).toBeGreaterThanOrEqual(4.5);
  });

  it("Pinkie placeholder: day uses the mode's --muted-strong, night >= 4.5:1", () => {
    expect(token(".agent-chat__composer-combobox textarea", false, "--fog-muted")).toBe(
      "var(--muted-strong)",
    );
    expect(
      worst(
        token(".agent-chat__composer-combobox textarea", true, "--fog-muted"),
        PINKIE_NIGHT_INPUT,
      ),
    ).toBeGreaterThanOrEqual(4.5);
  });

  it("keeps Pinkie rules out of Metre and carries no copy", () => {
    for (const r of rules()) {
      if (r.selector.includes("agent-chat__composer-combobox")) {
        expect(r.selector).toContain(':not([data-laolao-mode="metre"])');
      }
    }
    expect(body).not.toMatch(/content\s*:/);
  });
});
