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

  it("scopes pill ink to direct, settled night phrases without shimmer", () => {
    // Match selectors on a detached document. Never apply styles to the marked sample.
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(css);
    const selector = Array.from(sheet.cssRules)
      .filter((rule): rule is CSSStyleRule => rule instanceof CSSStyleRule)
      .filter((rule) => rule.style.color && rule.selectorText.includes(".pinkie-status-pill"))
      .map((rule) => rule.selectorText)
      .join(", ");
    const doc = new DOMParser().parseFromString(
      `<div class="pinkie-status-pill">
        <span class="pinkie-status__phrase"></span>
        <span class="pinkie-status__phrase is-shimmer"></span>
        <span class="pinkie-status__time"></span>
        <div><span class="pinkie-status__phrase"></span></div>
      </div>`,
      "text/html",
    );
    const pill = doc.body.firstElementChild!;
    for (const state of ["done", "oops", "thinking", "working", "writing", "asking"]) {
      pill.setAttribute("data-state", state);
      for (const night of [false, true]) {
        doc.documentElement.toggleAttribute("data-pinkie-night", night);
        const active = night && (state === "done" || state === "oops");
        const matches = Array.from(pill.querySelectorAll("*")).filter((node) =>
          node.matches(selector),
        );
        expect(matches).toHaveLength(Number(active));
        expect(matches[0]).toBe(active ? pill.firstElementChild : undefined);
      }
    }
  });

  it("leaves day and nonterminal text on the original pill color", () => {
    for (const state of ["done", "oops", "thinking", "working", "writing", "asking"]) {
      const { ink, inherited } = sample(state, state !== "done" && state !== "oops");
      expect(inherited).toBe("rgb(128, 82, 105)");
      expect(ink).toBe(inherited);
    }
  });
});
