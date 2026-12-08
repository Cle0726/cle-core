/* @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startMetreBackstage, type MetreBackstageTarget } from "./metre-backstage-boot.ts";

const target = () => window as unknown as MetreBackstageTarget;
const band = () => document.querySelector<HTMLElement>(".pk-metre-backstage");
const runView = (live: unknown) =>
  window.dispatchEvent(new CustomEvent("pinkie:run-view", { detail: { live } }));
const chat = (state: string) =>
  window.dispatchEvent(
    new CustomEvent("pinkie:gateway-event", { detail: { event: "chat", payload: { state } } }),
  );

describe("metre-backstage-boot", () => {
  let t = 1_000_000;
  beforeEach(() => {
    vi.useFakeTimers();
    t = 1_000_000;
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    document.body.innerHTML = '<div class="agent-chat__composer-combobox"></div>';
  });
  afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = "";
    document.documentElement.removeAttribute("data-laolao-mode");
  });

  it("stays empty while healthy and shows the gateway state when it drops", () => {
    const boot = startMetreBackstage(target(), () => t, true);
    expect(band()).toBeNull();
    window.dispatchEvent(new Event("pinkie:sidebar-gateway-lost"));
    expect(band()?.textContent).toBe("网关 断了");
    expect(band()?.dataset.tone).toBe("fail");
    window.dispatchEvent(new Event("pinkie:sidebar-gateway-ready"));
    expect(band()).toBeNull();
    boot?.dispose();
  });

  it("flags an unsynced run only after the 3s grace window", () => {
    const boot = startMetreBackstage(target(), () => t, true);
    chat("delta");
    runView({ active: false });
    expect(band()).toBeNull();
    t += 3500;
    boot?.paint();
    expect(band()?.textContent).toBe("不同步 · 同步");
    chat("final");
    expect(band()).toBeNull();
    boot?.dispose();
  });

  it("removes the band outside metre mode and on dispose", () => {
    const boot = startMetreBackstage(target(), () => t, false);
    expect(band()).not.toBeNull();
    document.documentElement.setAttribute("data-laolao-mode", "pinkie");
    boot?.paint();
    expect(band()).toBeNull();
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    boot?.paint();
    boot?.dispose();
    expect(band()).toBeNull();
  });

  it("is inert under the legacy injection and publishes no global", () => {
    const key = ["_", "_pinkieMetreBackstage"].join("");
    (window as unknown as Record<string, unknown>)[key] = {};
    expect(startMetreBackstage(target())).toBeNull();
    delete (window as unknown as Record<string, unknown>)[key];
    const before = Object.keys(window).filter((k) => k.startsWith("__"));
    const boot = startMetreBackstage(target());
    expect(Object.keys(window).filter((k) => k.startsWith("__"))).toEqual(before);
    boot?.dispose();
  });
});
