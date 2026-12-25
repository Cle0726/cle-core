/// <reference types="vite/client" />
import { expect, it } from "vitest";
import fxTheme from "../../styles/mode-transition-fx.css?raw";
import nightTheme from "../../styles/skin-night.css?raw";
import baseTheme from "../../styles/skin-theme.css?raw";

const scene = `
<section class="laolao-mode-transition laolao-mode-transition--fx laolao-mode-transition--project is-copy-in is-leaving" role="status">
  <canvas class="laolao-mode-transition__gl"></canvas>
  <div class="laolao-mode-transition__veil"></div>
  <div class="laolao-mode-transition__content">
    <p class="laolao-mode-transition__eyebrow">碧琪的模式切换</p>
    <h2 class="laolao-mode-transition__title"><span>项</span><span>目</span></h2>
    <div class="laolao-mode-transition__progress">
      <span class="laolao-mode-transition__fill laolao-mode-transition__fill-viewport"><span class="laolao-mode-transition__fill laolao-mode-transition__fill-surface"><span class="laolao-mode-transition__gloss"></span></span></span>
      <span class="laolao-mode-transition__message"><span class="laolao-mode-transition__msg">准备中</span></span>
    </div>
  </div>
</section>`;

it.each([390, 1440])(
  "keeps the FX overlay covering the route with a late base theme at %spx",
  (width) => {
    const frame = document.createElement("iframe");
    frame.style.cssText = `width:${width}px;height:800px;border:0`;
    document.body.append(frame);
    try {
      const doc = frame.contentDocument!;
      doc.documentElement.dataset.laolaoMode = "project";
      const style = doc.createElement("style");
      // The retained Product theme loads after the native boot sheets. Repeat
      // the shared theme selectors in that position to exercise the cascade.
      style.textContent = [baseTheme, fxTheme, baseTheme, nightTheme].join("\n");
      doc.head.append(style);
      doc.body.innerHTML = scene;
      const win = frame.contentWindow!;
      const css = (className: string) =>
        win.getComputedStyle(doc.querySelector(`.laolao-mode-transition${className}`)!);
      expect(css("").position).toBe("fixed");
      expect(css("").opacity).toBe("1");
      expect(css("").width).toBe(`${width}px`);
      expect(css("").height).toBe("800px");
      expect(css("__content").position).toBe("absolute");
      expect(css("__content").left).toBe(width === 390 ? "24px" : "100.8px");
      expect(css("__content").bottom).toBe(width === 390 ? "30px" : "72px");
      expect(css("__content").width).toBe(width === 390 ? "342px" : "440px");
      expect(css("__progress").height).toBe("42px");
      expect(css("__fill-viewport").backgroundImage).toBe("none");
      expect(css("__fill-surface").backgroundImage).toContain("linear-gradient");
      expect(
        win.getComputedStyle(
          doc.querySelector(".laolao-mode-transition__fill-viewport")!,
          "::before",
        ).display,
      ).toBe("none");
    } finally {
      frame.remove();
    }
  },
);

it("matches the classic night marker when only the native dark theme is present", () => {
  const frame = document.createElement("iframe");
  frame.style.cssText = "width:760px;height:500px;border:0";
  document.body.append(frame);
  try {
    const doc = frame.contentDocument!;
    const root = doc.documentElement;
    root.dataset.laolaoMode = "project";
    const style = doc.createElement("style");
    style.textContent = [baseTheme, fxTheme, nightTheme].join("\n");
    doc.head.append(style);
    doc.body.innerHTML = scene;
    const css = (className: string) =>
      frame.contentWindow!.getComputedStyle(
        doc.querySelector(`.laolao-mode-transition${className}`)!,
      );
    const inks = () => [
      css("__progress").backgroundColor,
      css("__progress").borderTopColor,
      css("__title").color,
      css("__message").color,
      css("__gl").filter,
      css("__veil").backgroundImage,
      css("__gloss").backgroundImage,
    ];
    const day = inks();
    root.dataset.pinkieNight = "";
    const night = inks();
    expect(night[0]).toBe("rgba(28, 22, 34, 0.78)");
    expect(night[2]).toBe("rgb(251, 231, 240)");
    expect(night[4]).toContain("brightness(0.6)");
    expect(night).not.toEqual(day);
    delete root.dataset.pinkieNight;
    root.dataset.themeMode = "dark";
    expect(inks()).toEqual(night);
    delete root.dataset.themeMode;
    root.dataset.theme = "dark";
    expect(inks()).toEqual(night);
    root.dataset.themeMode = "light";
    expect(inks()).toEqual(day);
  } finally {
    frame.remove();
  }
});
