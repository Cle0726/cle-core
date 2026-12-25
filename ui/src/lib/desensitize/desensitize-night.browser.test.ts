import { afterEach, expect, it } from "vitest";
import { DESENSITIZE_CSS } from "./desensitize.ts";
const clean: HTMLElement[] = [];
afterEach(() => {
  for (const node of clean.splice(0)) {
    node.remove();
  }
  document.documentElement.removeAttribute("data-theme-mode");
  document.documentElement.removeAttribute("data-pinkie-night");
});
function luminance(rgb: string) {
  const values = rgb
    .match(/\d+/g)!
    .slice(0, 3)
    .map(Number)
    .map((x) => x / 255)
    .map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
  return 0.2126 * values[0] + 0.7152 * values[1] + 0.0722 * values[2];
}
it.each(["data-theme-mode", "data-pinkie-night"])(
  "retains legible legacy night popover colors with %s",
  (attr) => {
    document.documentElement.setAttribute(attr, attr === "data-theme-mode" ? "dark" : "1");
    const style = document.createElement("style");
    style.textContent = DESENSITIZE_CSS;
    document.head.append(style);
    const pop = document.createElement("div");
    pop.id = "laolao-desensitize-pop";
    pop.innerHTML =
      '<div class="ds-head__title">脱敏</div><textarea class="ds-input">文本</textarea><div class="ds-status">状态</div>';
    document.body.append(pop);
    clean.push(style, pop);
    const css = getComputedStyle(pop);
    expect(css.color).toBe("rgb(241, 228, 236)");
    expect(css.backgroundImage).toContain("rgba(46, 30, 42, 0.96)");
    for (const selector of [".ds-head__title", ".ds-input", ".ds-status"]) {
      const fg = getComputedStyle(pop.querySelector(selector)!).color;
      expect((luminance(fg) + 0.05) / (luminance("rgb(46, 30, 42)") + 0.05)).toBeGreaterThanOrEqual(
        4.5,
      );
    }
  },
);
