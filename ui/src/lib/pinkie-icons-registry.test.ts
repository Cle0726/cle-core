// @vitest-environment jsdom
// K6-17 (#90): the static SVG registry, without booting its window bridge or loading CSS.
import { describe, expect, it } from "vitest";
import { PINKIE_ICONS } from "./pinkie-icons.ts";

// Identify each glyph by its ordered primitives, not a snapshot of path data.
const glyphs = {
  "new-session": [
    "g.pk-balloon > ellipse:not([stroke-dasharray])",
    "g.pk-balloon > path",
    "path.pk-string",
    "path.pk-plus.pk-a",
  ],
  temp: ['g.pk-balloon > ellipse[stroke-dasharray="2.3 2.5"]', "path.pk-string"],
  search: ["g.pk-lens > circle", "g.pk-lens > path", "g > path.pk-twinkle.pk-f"],
  works: ["path", "path", "path.pk-frost", "circle.pk-cherry.pk-f"],
  moon: ["path.pk-moon", "g > path.pk-twinkle.pk-f"],
  sun: ["g.pk-rays > path", "circle", "circle.pk-twinkle.pk-f"],
  wand: ["path.pk-wand", "g > path.pk-twinkle.pk-f", "path.pk-spark.pk-a", "path.pk-spark.pk-a"],
  globe: ["circle", "path", 'path.pk-sweep.pk-a[pathLength="100"]', "path"],
  more: [
    'circle.pk-dot.pk-solid[cx="6"]',
    'circle.pk-dot.pk-f[cx="12"]',
    'circle.pk-dot.pk-solid[cx="18"]',
  ],
  "party-space": [
    "g:not([class]) > path.pk-a",
    "g:not([class]) > path[opacity]",
    "g.pk-balloon > ellipse",
    "g.pk-balloon > path",
    "g.pk-balloon > path.pk-string",
    "path.pk-spark.pk-a",
  ],
  roundtable: [
    "g:not([class]) > path",
    "g:not([class]) > path",
    "g:not([class]) > path",
    "g:not([class]) > path",
    "circle[opacity]",
    "g > path.pk-twinkle.pk-f",
  ],
  "power-tuning": [
    "path",
    "path",
    'circle[cx="9"]',
    "path",
    "path",
    'circle.pk-f[cx="15.2"]',
    "path",
    "path",
    'circle[cx="10.6"]',
  ],
  whiteboard: ["rect", "path.pk-a", "path"],
};

describe("Pinkie icon registry", () => {
  it("covers every public name in order", () => {
    expect(PINKIE_ICONS.names).toEqual(Object.keys(glyphs));
  });

  it("keeps both fallbacks for names outside the registry", () => {
    for (const name of ["", "missing", "SUN"]) {
      expect(PINKIE_ICONS.markup(name)).toBe("");
      expect(PINKIE_ICONS.node(name)).toBeNull();
    }
  });

  for (const [name, parts] of Object.entries(glyphs)) {
    it(`returns the same ${name} glyph as markup and fresh SVG nodes`, () => {
      const { body } = new DOMParser().parseFromString(PINKIE_ICONS.markup(name), "text/html");
      expect(body.childElementCount).toBe(1);
      expect(body.textContent?.trim()).toBe("");

      const svg = PINKIE_ICONS.node(name);
      if (!(svg instanceof SVGSVGElement)) {
        throw new Error(`Missing SVG root for ${name}`);
      }
      expect(svg.isConnected).toBe(false);
      expect(svg.isEqualNode(body.firstElementChild)).toBe(true);
      expect(svg.classList.contains("pinkie-ic")).toBe(true);
      expect(svg.getAttribute("data-pinkie-ic")).toBe(name);
      expect(svg.getAttribute("viewBox")).toBe("0 0 24 24");
      expect(svg.getAttribute("aria-hidden")).toBe("true");

      const shapes = svg.querySelectorAll("rect, ellipse, circle, path");
      expect(shapes).toHaveLength(parts.length);
      for (const [index, selector] of parts.entries()) {
        const shape = shapes.item(index);
        expect(shape.matches(selector), `${name}[${index}]: ${selector}`).toBe(true);
      }
      for (const path of Array.from(svg.querySelectorAll("path"))) {
        expect(path.getAttribute("d")?.trim()).toBeTruthy();
      }

      const next = PINKIE_ICONS.node(name);
      expect(next).not.toBe(svg);
      expect(svg.isEqualNode(next)).toBe(true);
    });
  }
});
