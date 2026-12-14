/* @vitest-environment jsdom */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const sheet = new CSSStyleSheet();
sheet.replaceSync(readFileSync(join(import.meta.dirname, "session-board.css"), "utf8"));
const rules = Array.from(sheet.cssRules).filter(
  (rule): rule is CSSStyleRule => rule instanceof CSSStyleRule,
);

function directInk(skin: string, night: boolean, inPanel = true) {
  const doc = document.implementation.createHTMLDocument("");
  doc.documentElement.toggleAttribute("data-pinkie-night", night);
  const panel = doc.createElement("section");
  panel.className = inPanel ? "pk-sb-panel" : "pk-sb-metre";
  const empty = doc.createElement("div");
  empty.className = "pk-sb-empty";
  empty.dataset.skin = skin;
  const line = doc.createElement("p");
  empty.append(line);
  panel.append(empty);
  doc.body.append(panel);
  return rules.find((rule) => rule.style.color && line.matches(rule.selectorText))?.style.color;
}

function luminance(rgb: number[]) {
  const [r, g, b] = rgb.map((value) => {
    const c = value / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

describe("Pinkie session board empty caption", () => {
  it("keeps the theme token and a readable fallback on the day panel", () => {
    const base = rules.find((rule) => rule.selectorText === ".pk-sb-empty")?.style.color;
    const ink = directInk("pinkie", false) ?? base;
    const fallback = ink?.match(/^var\(--card-muted,\s*#([0-9a-f]{6})\)$/i)?.[1];
    expect(fallback).toBeTruthy();
    const fg = luminance([0, 2, 4].map((i) => Number.parseInt(fallback!.slice(i, i + 2), 16)));
    const bg = rules.find((rule) => rule.selectorText === ".pk-sb-panel")?.style.backgroundColor;
    expect(bg).toMatch(/^rgb\(/);
    const surface = luminance(bg!.slice(4, -1).split(",").map(Number));
    expect((surface + 0.05) / (fg + 0.05)).toBeGreaterThanOrEqual(4.5);
  });

  it("leaves night, Metre and unrelated captions to inherit their own colors", () => {
    expect(directInk("pinkie", true)).toBeUndefined();
    expect(directInk("metre", false, false)).toBeUndefined();
    expect(directInk("metre", false)).toBeUndefined();
    expect(directInk("pinkie", false, false)).toBeUndefined();
  });
});
