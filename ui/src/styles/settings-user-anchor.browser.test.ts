/// <reference types="vite/client" />

import { expect, it } from "vitest";
import baseCss from "./base.css?raw";
import configCss from "./config-quick.css?raw";
import layoutCss from "./layout.css?raw";
import mobileCss from "./layout.mobile.css?raw";
import settingsCss from "./settings-user.css?raw";

it.each([
  [390, 720],
  [820, 390],
] as const)("keeps the settings anchor and mode switch visible at %d×%d", (width, height) => {
  const frame = document.createElement("iframe");
  frame.style.cssText = `display:block;width:${width}px;height:${height}px;border:0`;
  document.body.append(frame);
  try {
    const doc = frame.contentDocument!;
    const win = frame.contentWindow!;
    const style = doc.createElement("style");
    style.textContent = [baseCss, layoutCss, mobileCss, configCss, settingsCss].join("\n");
    doc.head.append(style);
    doc.body.innerHTML = `
      <main class="content">
        <div class="content-header" id="settings-anchor">
          <div class="page-title">设置</div>
          <button class="config-view-toggle">切换</button>
        </div>
        <div class="config-view-toggle-row">移动备用切换</div>
        <div class="content-header" id="unrelated-header">其他页标题</div>
      </main>`;
    const anchor = doc.getElementById("settings-anchor")!;
    const toggle = anchor.querySelector<HTMLButtonElement>(".config-view-toggle")!;
    const fallback = doc.querySelector<HTMLElement>(".config-view-toggle-row")!;
    const unrelated = doc.getElementById("unrelated-header")!;
    const display = (element: HTMLElement) => win.getComputedStyle(element).display;

    expect(display(anchor)).toBe("none");
    expect(display(fallback)).toBe("flex");
    doc.body.dataset.pinkieUserSettings = "1";
    expect(display(anchor)).toBe("flex");
    expect(anchor.getBoundingClientRect().width).toBeGreaterThan(0);
    expect(toggle.getBoundingClientRect().width).toBeGreaterThan(0);
    expect(display(fallback)).toBe("none");
    expect(display(unrelated)).toBe("none");
    delete doc.body.dataset.pinkieUserSettings;
    expect(display(anchor)).toBe("none");
    expect(display(fallback)).toBe("flex");
  } finally {
    frame.remove();
  }
});
