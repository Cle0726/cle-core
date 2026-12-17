import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const css = ["learning-inline.css", "learning-explore.css"]
  .map((file) => readFileSync(join(import.meta.dirname, file), "utf8"))
  .join("\n");

function luminance(rgb: number[]) {
  const [r, g, b] = rgb.map((v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

// jsdom preserves the colour mix and var() names on SVG fill and stroke.
function segmentColor(style: CSSStyleDeclaration) {
  const mix = /^color-mix\(in srgb, var\((--[\w-]+)\) (\d+)%, var\((--[\w-]+)\)\)$/.exec(
    style.fill,
  );
  if (!mix) {
    throw new Error("Expected an sRGB segment blend: " + style.fill);
  }
  const token = (name: string) => {
    const hex = style.getPropertyValue(name).trim();
    expect(hex).toMatch(/^#[\da-f]{6}$/i);
    return [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
  };
  const a = token(mix[1]);
  const b = token(mix[3]);
  const weight = Number(mix[2]) / 100;
  return a.map((value, i) => value * weight + b[i] * (1 - weight));
}

describe("Explore split-bar numbers", () => {
  it.each(["day", "dark", "night"])("keeps both segment labels legible in %s", (mode) => {
    const frame = document.createElement("iframe");
    document.body.append(frame);
    try {
      const doc = frame.contentDocument!;
      doc.documentElement.dataset.themeMode = mode === "dark" ? "dark" : "light";
      doc.documentElement.toggleAttribute("data-pinkie-night", mode === "night");
      const sheet = doc.createElement("style");
      sheet.textContent = css;
      doc.head.append(sheet);
      // The native renderer interleaves rect/text. A narrow bar can be shorter
      // than its number: preserve its backing colour beyond the rounded edge.
      doc.body.innerHTML = `
        <div class="pinkie-learning-inline"><div class="pil-figure">
          <svg class="pil-svg" viewBox="0 0 280 250">
            <rect class="pil-seg-a" x="24" y="222" width="183.6" height="22" rx="4"/>
            <text class="pil-bar-label" x="116.8" y="237" text-anchor="middle">I₁ 92.3 mA</text>
            <rect class="pil-seg-b" x="209.6" y="222" width="44.4" height="22" rx="4"/>
            <text class="pil-bar-label" x="232.8" y="237" text-anchor="middle">I₂ 23.1 mA</text>
          </svg>
        </div></div>`;
      const computed = (el: Element) => frame.contentWindow!.getComputedStyle(el);
      for (const rect of doc.querySelectorAll("rect")) {
        const bar = computed(rect);
        const label = computed(rect.nextElementSibling!);
        expect(label.fill).toMatch(/^rgb\(\d+, \d+, \d+\)$/);
        const ink = luminance(label.fill.slice(4, -1).split(", ").map(Number));
        const bg = luminance(segmentColor(bar));
        const ratio = (Math.max(ink, bg) + 0.05) / (Math.min(ink, bg) + 0.05);
        expect(ratio, rect.getAttribute("class")!).toBeGreaterThanOrEqual(4.5);
        expect(label.stroke).toBe(bar.fill);
        expect(label.getPropertyValue("paint-order")).toMatch(/^stroke\b/);
        expect(Number.parseFloat(label.strokeWidth)).toBeGreaterThanOrEqual(2);
      }
    } finally {
      frame.remove();
    }
  });
});
