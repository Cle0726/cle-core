/* @vitest-environment jsdom */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(join(import.meta.dirname, "boot/875-process-card.css"), "utf8");

function sample(state: string, night: boolean) {
  const style = document.createElement("style");
  style.textContent = css;
  const pill = document.createElement("div");
  pill.className = "pinkie-status-pill";
  pill.dataset.state = state;
  const phrase = document.createElement("span");
  phrase.className = "pinkie-status__phrase";
  pill.append(phrase);
  const root = document.documentElement;
  const original = root.getAttribute("data-pinkie-night");
  try {
    root.toggleAttribute("data-pinkie-night", night);
    document.head.append(style);
    document.body.append(pill);
    return {
      ink: getComputedStyle(phrase).color,
      surface: getComputedStyle(pill).backgroundColor,
      inherited: getComputedStyle(pill).color,
    };
  } finally {
    style.remove();
    pill.remove();
    if (original === null) {
      root.removeAttribute("data-pinkie-night");
    } else {
      root.setAttribute("data-pinkie-night", original);
    }
  }
}

function luminance(rgb: number[]) {
  const [r, g, b] = rgb.map((value) => {
    const c = value / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

describe("static process status phrases", () => {
  it.each(["done", "oops"])("keeps night %s legible even over black", (state) => {
    const { ink, surface } = sample(state, true);
    expect(ink).toMatch(/^rgb\(/);
    expect(surface).toMatch(/^rgba\(/);
    const fg = luminance(ink.slice(4, -1).split(",").map(Number));
    const [r, g, b, alpha] = surface.slice(5, -1).split(",").map(Number);
    // The light, translucent pill is darkest with black behind it.
    const bg = luminance([r, g, b].map((v) => v * alpha));
    expect((bg + 0.05) / (fg + 0.05)).toBeGreaterThanOrEqual(4.5);
  });

  it("leaves day and nonterminal text on the original pill color", () => {
    for (const state of ["done", "oops", "thinking", "working", "writing", "asking"]) {
      const { ink, inherited } = sample(state, state !== "done" && state !== "oops");
      expect(inherited).toBe("rgb(128, 82, 105)");
      expect(ink).toBe(inherited);
    }
  });
});
