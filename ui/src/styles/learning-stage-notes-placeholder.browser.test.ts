/// <reference types="vite/client" />
import { expect, it } from "vitest";
import baseStyles from "../styles.css?inline";

const bootStyles = import.meta.glob("./boot/*.css", {
  eager: true,
  query: "?inline",
  import: "default",
}) as Record<string, string>;
const controlStyles =
  baseStyles +
  Object.keys(bootStyles)
    .toSorted()
    .map((file) => bootStyles[file])
    .join("\n");
const rgb = (value: string) =>
  value.startsWith("#")
    ? [1, 3, 5].map((i) => Number.parseInt(value.slice(i, i + 2), 16))
    : (value.match(/[\d.]+/g) ?? []).map(Number);
const luminance = (value: number[]) =>
  value
    .slice(0, 3)
    .map((n) => n / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
    .reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
const contrast = (a: number[], b: number[]) => {
  const [hi, lo] = [luminance(a), luminance(b)].toSorted((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
const composite = (layer: number[], background: number[]) =>
  background.map((n, i) => Math.round(layer[i] * (layer[3] ?? 1) + n * (1 - (layer[3] ?? 1))));

it.each([390, 820])(
  "preserves old notes search placeholder contrast and colors at %ipx",
  (width) => {
    const iframe = document.createElement("iframe");
    iframe.style.cssText = `width:${width}px;height:500px;border:0`;
    document.body.append(iframe);
    try {
      const doc = iframe.contentDocument!;
      const view = iframe.contentWindow!;
      const root = doc.documentElement;
      root.dataset.laolaoMode = "learning";
      const style = doc.createElement("style");
      style.textContent = controlStyles;
      doc.head.append(style);
      doc.body.innerHTML = `<section class="laolao-learning-notes"><input class="laolao-learning-notes__search" placeholder="搜索笔记"></section><input class="outside" placeholder="不相关">`;
      const notes = doc.querySelector(".laolao-learning-notes")!;
      const search = doc.querySelector(".laolao-learning-notes__search")!;
      for (const dark of [false, true]) {
        root.dataset.themeMode = dark ? "dark" : "light";
        root.toggleAttribute("data-pinkie-night", dark);
        const noteCss = view.getComputedStyle(notes),
          searchCss = view.getComputedStyle(search),
          placeholder = view.getComputedStyle(search, "::placeholder");
        const paper = noteCss.getPropertyValue("--notes-paper").trim();
        const card = noteCss.getPropertyValue("--notes-card").trim();
        expect(paper.toLowerCase()).toBe(dark ? "#1f1d1a" : "#fbfaf7");
        expect(card.toLowerCase()).toBe(dark ? "#272421" : "#fffefa");
        expect(placeholder.color).toBe(dark ? "rgb(163, 157, 145)" : "rgb(107, 112, 104)");
        const layer = rgb(searchCss.backgroundColor);
        const backgrounds = dark
          ? [composite(layer, rgb(paper)), composite(layer, rgb(card))]
          : [layer, rgb(paper), rgb(card)];
        const min = (color: number[]) => Math.min(...backgrounds.map((bg) => contrast(color, bg)));
        expect(min(rgb(placeholder.color))).toBeGreaterThanOrEqual(4.5);
        // The original Product negative colors must fail the same contrast gate.
        expect(min(rgb(dark ? "#7f7a70" : "#979d91"))).toBeLessThan(4.5);
        expect(
          view.getComputedStyle(doc.querySelector(".outside")!, "::placeholder").color,
        ).not.toBe(placeholder.color);
      }
    } finally {
      iframe.remove();
    }
  },
);
