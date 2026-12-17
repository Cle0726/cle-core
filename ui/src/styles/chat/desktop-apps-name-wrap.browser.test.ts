/// <reference types="vite/client" />

import { describe, expect, it } from "vitest";
import settingsCss from "../settings-user.css?raw";
import appsCss from "./desktop-apps.css?raw";

describe("desktop app names in settings", () => {
  it.each([320, 781, 820])("keeps an unbroken name away from actions at %ipx", (width) => {
    const frame = document.createElement("iframe");
    frame.style.cssText = `width:${width}px;height:600px;border:0`;
    document.body.append(frame);
    try {
      const doc = frame.contentDocument!;
      const style = doc.createElement("style");
      style.textContent = settingsCss + appsCss;
      doc.head.append(style);
      doc.body.innerHTML = `
        <div id="laolao-user-settings" style="inset:0;width:100%;font-family:monospace">
          <div class="pinkie-user-settings__scroll">
            <section class="pinkie-user-settings__card pk-apps-card">
              <div class="pk-apps-list">
                <div class="pinkie-user-settings__row pk-apps-row">
                  <div class="pinkie-user-settings__row-copy">
                    <span class="pinkie-user-settings__row-title"></span>
                    <span class="pinkie-user-settings__hint">v1，有新版本 v4</span>
                  </div>
                  <div class="pinkie-user-settings__row-control pk-apps-row__actions">
                    <button type="button" class="pk-apps-update">更新成新版本</button>
                    <button type="button" class="pinkie-art-btn">打开</button>
                    <button type="button" class="pinkie-art-btn">卸载</button>
                  </div>
                </div>
              </div>
            </section>
          </div>
        </div>`;
      const title = doc.querySelector<HTMLElement>(".pinkie-user-settings__row-title")!;
      const row = doc.querySelector<HTMLElement>(".pk-apps-row")!;
      const scroll = doc.querySelector<HTMLElement>(".pinkie-user-settings__scroll")!;
      const actions = Array.from(doc.querySelectorAll<HTMLButtonElement>(".pk-apps-row button"));
      const range = doc.createRange();
      for (const name of ["每日清单", "W".repeat(40)]) {
        title.textContent = name;
        range.selectNodeContents(title);
        const copyRight = title.parentElement!.getBoundingClientRect().right;
        const rowBox = row.getBoundingClientRect();
        const lines = Array.from(range.getClientRects());
        expect(lines.length).toBeGreaterThan(0);
        expect(title.textContent).toBe(name);
        expect(lines.every((r) => r.right <= copyRight + 0.5)).toBe(true);
        expect(scroll.scrollWidth).toBe(scroll.clientWidth);
        for (const button of actions) {
          const rect = button.getBoundingClientRect();
          expect(rect.width).toBeGreaterThan(0);
          expect(rect.right).toBeLessThanOrEqual(rowBox.right + 0.5);
          expect(
            lines.some(
              (r) =>
                r.left < rect.right &&
                r.right > rect.left &&
                r.top < rect.bottom &&
                r.bottom > rect.top,
            ),
          ).toBe(false);
        }
      }
    } finally {
      frame.remove();
    }
  });
});
