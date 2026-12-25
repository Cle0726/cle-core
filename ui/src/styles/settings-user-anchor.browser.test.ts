/// <reference types="vite/client" />

import { html } from "lit";
import { expect, it } from "vitest";
import { SettingsUserOverlay } from "../pages/config/settings-user-overlay.ts";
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

it.each([
  [1440, 800],
  [820, 390],
  [390, 720],
] as const)(
  "anchors a native common settings overlay and keeps its own scroll at %d×%d",
  (width, height) => {
    const frame = document.createElement("iframe");
    frame.style.cssText = `display:block;width:${width}px;height:${height}px;border:0`;
    document.body.append(frame);
    const doc = frame.contentDocument!;
    const win = frame.contentWindow!;
    const style = doc.createElement("style");
    style.textContent = [baseCss, layoutCss, mobileCss, configCss, settingsCss].join("\n");
    doc.head.append(style);
    doc.body.innerHTML = `
    <main class="content">
      <openclaw-config-page>
        <div class="content-header"><div class="page-title">设置</div><button class="config-view-toggle">切换</button></div>
        <div class="config-view-toggle-row">备用切换</div>
      </openclaw-config-page>
    </main>`;
    const page = doc.querySelector<HTMLElement>("openclaw-config-page")!;
    const anchor = page.querySelector<HTMLElement>(".content-header")!;
    const overlay = new SettingsUserOverlay(page);
    try {
      overlay.sync(html`<div style="height: 1600px">Common settings</div>`);
      const root = doc.querySelector<HTMLElement>(".pinkie-native-settings-overlay")!;
      const scroll = root.querySelector<HTMLElement>(".pinkie-native-settings-overlay__scroll")!;
      expect(root.parentElement).toBe(doc.body);
      const a = anchor.getBoundingClientRect();
      const r = root.getBoundingClientRect();
      expect(a.width).toBeGreaterThan(0);
      expect(r.left).toBeCloseTo(a.left, 1);
      expect(r.width).toBeCloseTo(a.width, 1);
      expect(r.top).toBeCloseTo(a.bottom + 10, 1);
      expect(r.bottom).toBeCloseTo(height, 1);
      expect(win.getComputedStyle(root).position).toBe("fixed");
      expect(scroll.scrollHeight).toBeGreaterThan(scroll.clientHeight);
      scroll.scrollTop = 100;
      expect(scroll.scrollTop).toBe(100);
      expect(win.getComputedStyle(page.querySelector(".config-view-toggle-row")!).display).toBe(
        "none",
      );
      overlay.dispose();
      expect(root.isConnected).toBe(false);
      expect(page.hasAttribute("data-pinkie-native-settings")).toBe(false);
    } finally {
      overlay.dispose();
      frame.remove();
    }
  },
);
