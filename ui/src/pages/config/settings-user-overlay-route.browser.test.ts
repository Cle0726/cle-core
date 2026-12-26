/// <reference types="vite/client" />

import { html } from "lit";
import { expect, it, vi } from "vitest";
import { ConfigPage } from "./config-page.ts";
import { defineSettingsUserCards } from "./settings-user-cards.ts";
import { SettingsUserOverlay } from "./settings-user-overlay.ts";
import baseCss from "../../styles/base.css?raw";
import quickCss from "../../styles/config-quick.css?raw";
import layoutCss from "../../styles/layout.css?raw";
import mobileCss from "../../styles/layout.mobile.css?raw";
import settingsCss from "../../styles/settings-user.css?raw";

it("keeps the native quick settings portal and advanced tab mutually exclusive across route changes", async () => {
  defineSettingsUserCards();
  const style = document.createElement("style");
  style.textContent = [baseCss, layoutCss, mobileCss, quickCss, settingsCss].join("\n");
  document.head.append(style);
  const shell = document.createElement("main");
  shell.className = "content";
  const page = new ConfigPage();
  const subscribe = () => () => {};
  const request = vi.fn(async () => ({}));
  const navigate = vi.fn();
  Object.assign(page, {
    context: {
      basePath: "",
      navigate,
      preload: vi.fn(),
      runtimeConfig: {
        subscribe,
        state: {
          client: { request },
          connected: false,
          configSnapshot: { hash: "test", config: {} },
          configSchema: { type: "object", properties: {} },
          configRaw: "{}",
          configRawOriginal: "{}",
          configValid: true,
          configIssues: [],
          configUiHints: {},
          configForm: {},
          configFormOriginal: {},
        },
      },
      gateway: {
        subscribe,
        snapshot: { connected: false, client: null, hello: null },
        connection: { gatewayUrl: "ws://test.invalid" },
      },
      config: { subscribe, current: { assistantIdentity: { name: "Test" } } },
      overlays: { subscribe, snapshot: { updateRunning: false } },
      webPush: { subscribe, snapshot: {} },
      theme: { subscribe },
    },
  });
  shell.append(page);
  document.body.append(shell);
  try {
    await page.updateComplete;
    const root = document.querySelector<HTMLElement>(".pinkie-native-settings-overlay")!;
    expect(root.parentElement).toBe(document.body);
    expect(root.querySelector(".qs-card--model")).not.toBeNull();
    expect(page.querySelector(".qs-container")).toBeNull();
    const tab = (index: number) =>
      page.querySelectorAll<HTMLButtonElement>('.content-header [role="tab"]')[index];
    tab(1).focus();
    tab(1).click();
    await page.updateComplete;
    expect(root.isConnected).toBe(false);
    expect(page.querySelector(".pinkie-native-settings-overlay")).toBeNull();
    expect(page.hasAttribute("data-pinkie-native-settings")).toBe(false);
    expect(tab(1).getAttribute("aria-selected")).toBe("true");
    tab(0).click();
    await page.updateComplete;
    expect(document.querySelectorAll(".pinkie-native-settings-overlay")).toHaveLength(1);
    expect(page.querySelector(".qs-container")).toBeNull();
    page.pageId = "communications";
    await page.updateComplete;
    expect(document.querySelector(".pinkie-native-settings-overlay")).toBeNull();
    page.pageId = "config";
    await page.updateComplete;
    expect(document.querySelectorAll(".pinkie-native-settings-overlay")).toHaveLength(1);
    // Legacy can take over after the native page was mounted.
    Reflect.set(window, "__laolaoUserSettingsPageLoaded", true);
    page.requestUpdate();
    await page.updateComplete;
    expect(document.querySelector(".pinkie-native-settings-overlay")).toBeNull();
    expect(page.querySelector(".qs-container")).not.toBeNull();
    expect(page.querySelector("#pinkie-native-user-settings")).toBeNull();
  } finally {
    Reflect.deleteProperty(window, "__laolaoUserSettingsPageLoaded");
    shell.remove();
    style.remove();
  }
});

it("remeasures a same-size header displaced after the resize event and disposes the overlay", async () => {
  const page = document.createElement("section");
  const spacer = document.createElement("div");
  const header = document.createElement("header");
  header.className = "content-header";
  Object.assign(header.style, { width: "400px", height: "40px" });
  page.append(spacer, header);
  document.body.append(page);
  const overlay = new SettingsUserOverlay(page);
  try {
    overlay.sync(html`Common`);
    const root = document.querySelector<HTMLElement>(".pinkie-native-settings-overlay")!;
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    });
    const initial = header.getBoundingClientRect();
    expect(Number.parseFloat(root.style.top)).toBe(initial.bottom + 10);
    window.dispatchEvent(new Event("resize"));
    // The late reflow moves the header without changing its observed box size.
    spacer.style.height = "14px";
    const shifted = header.getBoundingClientRect();
    expect(shifted.height).toBe(initial.height);
    expect(shifted.width).toBe(initial.width);
    expect(shifted.bottom - initial.bottom).toBe(14);
    await expect
      .poll(() => Number.parseFloat(root.style.top), { timeout: 1800 })
      .toBe(shifted.bottom + 10);
    overlay.dispose();
    expect(root.isConnected).toBe(false);
    expect(page.hasAttribute("data-pinkie-native-settings")).toBe(false);
  } finally {
    overlay.dispose();
    page.remove();
  }
});
