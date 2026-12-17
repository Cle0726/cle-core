/// <reference types="vite/client" />

import type { LitElement } from "lit";
import { expect, it, vi } from "vitest";
import "../components/connection-banner.ts";
import { i18n, t } from "../i18n/index.ts";
import baseCss from "./base.css?raw";
import wrapCss from "./boot/833-connection-banner.css?raw";
import componentsCss from "./components.css?raw";

it.each([
  ["de", 320],
  ["fr", 390],
  ["de", 641],
  ["zh-CN", 320],
  ["en", 390],
  ["de", 1280],
] as const)(
  "keeps the %s retry action inside the connection pill at %dpx",
  async (locale, width) => {
    const previousLocale = i18n.getLocale();
    const frame = document.createElement("iframe");
    frame.style.cssText = `width:${width}px;height:200px;border:0`;
    document.body.append(frame);
    try {
      await i18n.setLocale(locale);
      expect(i18n.getLocale()).toBe(locale);
      const doc = frame.contentDocument!;
      const style = doc.createElement("style");
      style.textContent = [baseCss, componentsCss].join("\n");
      doc.head.append(style);

      const onRetry = vi.fn();
      const banner = document.createElement("openclaw-connection-banner") as LitElement;
      Object.assign(banner, { props: { lastError: null, onRetry } });
      doc.body.append(banner);
      await banner.updateComplete;

      const pill = banner.querySelector<HTMLElement>(".connection-banner__pill")!;
      const retry = banner.querySelector<HTMLButtonElement>(".connection-banner__retry")!;
      const state = banner.querySelector<HTMLElement>(".connection-banner__state")!;
      const before = [pill.offsetWidth, pill.offsetHeight, retry.offsetWidth];
      style.textContent += "\n" + wrapCss;

      const box = pill.getBoundingClientRect();
      const button = retry.getBoundingClientRect();
      expect(box.left).toBeGreaterThanOrEqual(0);
      expect(box.right).toBeLessThanOrEqual(width);
      expect(button.right).toBeLessThanOrEqual(box.right);
      expect(retry.textContent?.trim()).toBe(t("connection.retryNow"));
      expect(retry.scrollWidth).toBeLessThanOrEqual(retry.clientWidth);
      expect(state.offsetWidth > 0).toBe(width > 640);
      expect(doc.elementFromPoint(button.right - 6, button.y + button.height / 2)).toBe(retry);
      retry.focus();
      expect(doc.activeElement).toBe(retry);
      retry.click();
      expect(onRetry).toHaveBeenCalledOnce();

      if (width === 1280 || locale === "zh-CN" || locale === "en") {
        expect([pill.offsetWidth, pill.offsetHeight, retry.offsetWidth]).toEqual(before);
      }
    } finally {
      frame.remove();
      await i18n.setLocale(previousLocale);
    }
  },
);

it("drops the desktop sidebar offset immediately when reduced motion is active", () => {
  const frame = document.createElement("iframe");
  frame.style.cssText = "width:1280px;height:200px;border:0";
  document.body.append(frame);
  try {
    const doc = frame.contentDocument!;
    const style = doc.createElement("style");
    // Exercise the real reduced-motion declarations regardless of the runner's OS setting.
    style.textContent = [baseCss, componentsCss, wrapCss]
      .join("\n")
      .replaceAll("(prefers-reduced-motion: reduce)", "all");
    doc.head.append(style);
    const lane = doc.createElement("div");
    lane.className = "connection-banner";
    doc.body.append(lane);
    lane.style.setProperty("--shell-nav-width", "258px");
    expect(lane.getBoundingClientRect().left).toBe(258);
    frame.style.width = "320px";
    lane.style.setProperty("--shell-nav-width", "0px");
    // Do not wait for transitionend: the first narrow frame must already fit.
    expect(lane.getBoundingClientRect().left).toBe(0);
  } finally {
    frame.remove();
  }
});
