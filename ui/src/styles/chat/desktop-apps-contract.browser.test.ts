/// <reference types="vite/client" />
import { describe, expect, it } from "vitest";
import baseCss from "../base.css?raw";
import settingsCss from "../settings-user.css?raw";
import metreCss from "../skin-metre.css?raw";
import nightCss from "../skin-night.css?raw";
import themeCss from "../skin-theme.css?raw";
import artifactsCss from "./artifacts.css?raw";
import appsCss from "./desktop-apps.css?raw";

function fixture(width: number) {
  const frame = document.createElement("iframe");
  frame.style.cssText = `width:${width}px;height:600px;border:0`;
  document.body.append(frame);
  const doc = frame.contentDocument!;
  const win = frame.contentWindow!;
  const style = doc.createElement("style");
  style.textContent = [
    baseCss,
    appsCss,
    themeCss,
    nightCss,
    settingsCss,
    artifactsCss,
    metreCss,
  ].join("\n");
  doc.head.append(style);
  doc.body.innerHTML = `<div class="laolao-modal pk-apps-dialog"><button class="laolao-modal__button laolao-modal__button--primary">安装</button><button class="laolao-modal__button">取消</button><label class="pk-apps-dialog__perm"><input type="checkbox" checked>读取作品</label></div>
    <div id="laolao-user-settings"><div class="pk-apps-card"><div class="pinkie-user-settings__row pk-apps-row"><div class="pinkie-user-settings__row-copy"><span>说明</span></div><div class="pinkie-user-settings__row-control pk-apps-row__actions"><button class="pk-apps-update">更新成新版本</button></div></div></div></div>
    <button class="laolao-mode-switcher" aria-expanded="false"><span class="laolao-mode-button__arrow"></span></button>`;
  const primary = doc.querySelector<HTMLButtonElement>(".laolao-modal__button--primary")!;
  const secondary = doc.querySelector<HTMLButtonElement>(
    ".laolao-modal__button:not(.laolao-modal__button--primary)",
  )!;
  const update = doc.querySelector<HTMLButtonElement>(".pk-apps-update")!;
  const checkbox = doc.querySelector<HTMLInputElement>("input")!;
  const canvas = doc.createElement("canvas");
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  const rgb = (color: string) => {
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
    expect(a).toBe(255);
    return [r, g, b];
  };
  const luminance = (value: number[]) =>
    value
      .map((x) => x / 255)
      .map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4))
      .reduce((sum, x, i) => sum + x * [0.2126, 0.7152, 0.0722][i]!, 0);
  const contrast = (a: string, b: string) => {
    const values = [luminance(rgb(a)), luminance(rgb(b))].toSorted((x, y) => y - x);
    return (values[0]! + 0.05) / (values[1]! + 0.05);
  };
  return { frame, doc, win, primary, secondary, update, checkbox, rgb, contrast };
}

describe("desktop app modal computed style contracts", () => {
  it.each(["chat", "project", "thinking", "learning", "unrestricted", "metre"])(
    "preserves day/night accent, contrast, shape and checkbox in %s",
    (mode) => {
      const f = fixture(820);
      try {
        f.doc.documentElement.dataset.laolaoMode = mode;
        for (const night of [false, true]) {
          f.doc.documentElement.toggleAttribute("data-pinkie-night", night);
          f.doc.documentElement.dataset.theme = night ? "dark" : "light";
          f.doc.documentElement.dataset.themeMode = night ? "dark" : "light";
          const p = f.win.getComputedStyle(f.primary),
            u = f.win.getComputedStyle(f.update),
            secondary = f.win.getComputedStyle(f.secondary);
          expect(
            f.contrast(p.color, p.backgroundColor),
            `${mode} ${night} primary ${p.color}/${p.backgroundColor}`,
          ).toBeGreaterThanOrEqual(4.5);
          expect(
            f.contrast(u.color, u.backgroundColor),
            `${mode} ${night} update ${u.color}/${u.backgroundColor}`,
          ).toBeGreaterThanOrEqual(4.5);
          expect(f.rgb(u.backgroundColor)).toEqual(f.rgb(p.backgroundColor));
          expect(f.rgb(u.color)).toEqual(f.rgb(p.color));
          expect(f.rgb(f.win.getComputedStyle(f.checkbox).accentColor)).toEqual(
            f.rgb(p.backgroundColor),
          );
          expect(p.borderRadius).toBe(mode === "metre" ? "6px" : "999px");
          expect(secondary.borderRadius).toBe(mode === "metre" ? "6px" : "999px");
          expect(u.height).toBe("28px");
          if (night) {
            expect(f.contrast("white", p.backgroundColor)).toBeLessThan(4.5);
          }
        }
      } finally {
        f.frame.remove();
      }
    },
  );
  it.each([780, 820])("lays out app copy and controls at %ipx", (width) => {
    const f = fixture(width);
    try {
      const row = f.doc.querySelector<HTMLElement>(".pk-apps-row")!;
      const copy = row.firstElementChild!.getBoundingClientRect();
      const actions = row.lastElementChild!.getBoundingClientRect();
      expect(f.win.getComputedStyle(row).gridTemplateColumns.split(" ")).toHaveLength(
        width <= 780 ? 1 : 2,
      );
      if (width <= 780) {
        expect(actions.top).toBeGreaterThanOrEqual(copy.bottom);
      } else {
        expect(actions.left).toBeGreaterThanOrEqual(copy.right);
      }
    } finally {
      f.frame.remove();
    }
  });
  it("reduced-motion rules leave the rotated mode arrow intact", () => {
    const f = fixture(820);
    try {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(themeCss);
      const reduced = Array.from(sheet.cssRules).filter(
        (rule) =>
          rule instanceof CSSMediaRule &&
          rule.conditionText.includes("prefers-reduced-motion: reduce"),
      );
      expect(reduced.length).toBeGreaterThan(0);
      const style = f.doc.createElement("style");
      style.textContent =
        reduced
          .flatMap((rule) =>
            Array.from((rule as CSSMediaRule).cssRules).map((nested) => nested.cssText),
          )
          .join("\n") + ".laolao-mode-button__arrow { transition-duration: 0s; }";
      f.doc.head.append(style);
      const arrow = f.doc.querySelector<HTMLElement>(".laolao-mode-button__arrow")!;
      const matrix = new DOMMatrixReadOnly(f.win.getComputedStyle(arrow).transform);
      expect(matrix.a).toBeCloseTo(Math.SQRT1_2, 4);
      expect(matrix.b).toBeCloseTo(Math.SQRT1_2, 4);
      arrow.parentElement!.setAttribute("aria-expanded", "true");
      const open = new DOMMatrixReadOnly(f.win.getComputedStyle(arrow).transform);
      expect(open.a).toBeCloseTo(-Math.SQRT1_2, 4);
      expect(open.b).toBeCloseTo(-Math.SQRT1_2, 4);
    } finally {
      f.frame.remove();
    }
  });
});
