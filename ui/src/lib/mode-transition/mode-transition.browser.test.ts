/// <reference types="vite/client" />
import { expect, it } from "vitest";
import classicShell from "../../styles/classic-shell.css?raw";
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

it.each([390, 820, 1440].flatMap((width) => [false, true].map((dark) => ({ width, dark }))))(
  "inherits the glass radius with both classic-shell owners ($width, dark=$dark)",
  ({ width, dark }) => {
    const frame = document.createElement("iframe");
    frame.style.cssText = `width:${width}px;height:840px;border:0`;
    document.body.append(frame);
    try {
      const doc = frame.contentDocument!;
      const root = doc.documentElement;
      root.dataset.pinkieNativeGlass = "1";
      root.dataset.laolaoMode = "project";
      root.dataset.themeMode = dark ? "dark" : "light";
      if (dark) {
        root.dataset.pinkieNight = "";
      }
      // Reproduce the normal glass window's inherited parent radius, and prove
      // this is inheritance, not a hard-coded 22px over every overlay.
      root.style.borderRadius = "22px";
      doc.body.style.borderRadius = "inherit";
      const style = doc.createElement("style");
      style.textContent = [baseTheme, classicShell, fxTheme, nightTheme].join("\n");
      doc.head.append(style);
      doc.body.innerHTML =
        scene +
        '<section class="laolao-mode-transition ordinary-transition"></section>' +
        '<section class="laolao-splash"></section>';
      const radius = (selector: string) =>
        frame.contentWindow!.getComputedStyle(doc.querySelector(selector)!).borderRadius;
      const check = (expected: string) => {
        expect(radius(".laolao-mode-transition--fx")).toBe(expected);
        expect(radius(".ordinary-transition")).toBe("21px");
        expect(radius(".laolao-splash")).toBe("21px");
      };
      check("22px");
      // Product laolao-classic-shell.css:328–331 is loaded later than native
      // sheets during a rolling retirement. Exercise its real selector and
      // explicit ownership link while deliberately omitting old FX CSS.
      const link = doc.createElement("link");
      link.rel = "stylesheet";
      link.href = "/laolao-classic-shell.css";
      doc.head.append(link);
      const retainedClassic = doc.createElement("style");
      retainedClassic.textContent = `html[data-pinkie-native-glass="1"] :is(.laolao-splash, .laolao-mode-transition) {
        inset: 1px;
        border-radius: 21px;
      }`;
      doc.head.append(retainedClassic);
      check("22px");
      root.style.borderRadius = "28px";
      check("28px");
    } finally {
      frame.remove();
    }
  },
);
