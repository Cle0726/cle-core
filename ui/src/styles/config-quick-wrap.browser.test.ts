/// <reference types="vite/client" />

import { describe, expect, it } from "vitest";
import baseCss from "./base.css?raw";
import quickCss from "./config-quick.css?raw";

describe("quick settings appearance", () => {
  it.each([
    { width: 320, label: "W".repeat(80), wraps: true },
    { width: 820, label: "深夜的森林和天空中摇曳的月亮".repeat(4), wraps: true },
    { width: 320, label: "Misty Dusk", wraps: false },
  ])(
    "keeps the theme name inside its own control at $width px ($wraps)",
    ({ width, label, wraps }) => {
      const frame = document.createElement("iframe");
      frame.style.cssText = `width:${width}px;height:400px;border:0`;
      document.body.append(frame);
      try {
        const doc = frame.contentDocument!;
        const style = doc.createElement("style");
        style.textContent = baseCss + quickCss;
        doc.head.append(style);
        doc.body.innerHTML = `
        <section class="qs-card qs-card--appearance">
          <div class="qs-card__body qs-appearance">
            <div class="qs-row qs-row--stacked">
              <span class="qs-row__label">Theme</span>
              <div class="qs-segmented">
                <button class="qs-segmented__btn">Claw</button>
                <button class="qs-segmented__btn">Knot</button>
                <button class="qs-segmented__btn">Dash</button>
                <button class="qs-segmented__btn"></button>
              </div>
            </div>
            <div class="qs-row qs-row--stacked"><span class="qs-row__label">Mode</span></div>
          </div>
        </section>`;
        const group = doc.querySelector<HTMLElement>(".qs-segmented")!;
        const button = group.querySelector<HTMLButtonElement>("button:last-child")!;
        button.textContent = label;
        button.focus();

        const box = button.getBoundingClientRect();
        const range = doc.createRange();
        range.selectNodeContents(button);
        expect(group.clientWidth).toBeGreaterThan(0);
        expect(group.scrollWidth).toBe(group.clientWidth);
        expect(button.scrollWidth).toBe(button.clientWidth);
        expect(range.getClientRects().length > 1).toBe(wraps);
        expect(doc.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)).toBe(
          button,
        );
      } finally {
        frame.remove();
      }
    },
  );
});
