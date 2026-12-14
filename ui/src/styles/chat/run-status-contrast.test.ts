/* @vitest-environment jsdom */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const sheet = new CSSStyleSheet();
sheet.replaceSync(readFileSync(join(import.meta.dirname, "run-status.css"), "utf8"));
const rules = Array.from(sheet.cssRules).filter(
  (rule): rule is CSSStyleRule => rule instanceof CSSStyleRule,
);
const base = ".pinkie-run-native";
const emphasis = base + ':is([data-tone="slow"], [data-tone="warn"], [data-tone="done"])';
const night = "html[data-pinkie-night] ";

function style(selector: string) {
  return rules.find((rule) => {
    const header = rule.selectorText.replace(/\s+/g, " ");
    return header === selector || header.startsWith(selector + ",");
  })?.style;
}

function luminance(rgb: number[]) {
  const [r, g, b] = rgb.map((channel) => {
    const c = channel / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

// The glass is translucent. Check the actual stops over the least favorable
// backdrop: black behind dark daytime ink, white behind light nighttime ink.
function checkInk(ink: string, dark: boolean) {
  const sample = document.createElement("span").style;
  sample.color = ink;
  expect(sample.color).toMatch(/^rgb\(/);
  const fg = luminance(Array.from(sample.color.matchAll(/\d+/g), (match) => Number(match[0])));
  const background = style((dark ? night : "") + base + " .pk-run__body")?.background ?? "";
  const stops = Array.from(background.matchAll(/rgba\(([^)]+)\)/g));
  expect(stops).toHaveLength(dark ? 1 : 2);
  for (const stop of stops) {
    const [r, g, b, alpha] = stop[1].split(",").map(Number);
    const bg = luminance([r, g, b].map((v) => v * alpha + (dark ? 255 : 0) * (1 - alpha)));
    const contrast = dark ? (fg + 0.05) / (bg + 0.05) : (bg + 0.05) / (fg + 0.05);
    expect(contrast, ink + " on " + stop[0]).toBeGreaterThanOrEqual(4.5);
  }
}

describe("native slow, warning and completion status contrast", () => {
  it.each(["text", "meta"])("keeps daytime %s legible on both gradient stops", (part) => {
    const target = " .pk-run__" + part;
    checkInk(style(emphasis + target)?.color || style(base + target)?.color || "", false);
  });

  it("keeps the night theme override and a legible metadata fallback", () => {
    const target = " .pk-run__meta";
    const color = style(night + emphasis + target)?.color || style(night + base + target)?.color;
    const fallback = color?.match(/^var\(--n-muted,\s*(#[\da-f]{6})\)$/i);
    expect(fallback).toBeTruthy();
    checkInk(fallback?.[1] ?? "", true);
  });
});
