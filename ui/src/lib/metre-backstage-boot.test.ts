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
const win = () => window as unknown as Record<string, unknown>;

describe("metre-backstage-boot", () => {
  let t = 1_000_000;
  beforeEach(() => {
    vi.useFakeTimers();
    t = 1_000_000;
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    document.body.innerHTML =
      '<div class="chat-main"><div class="agent-chat__composer-controls"></div></div>';
  });
  afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = "";
    document.documentElement.removeAttribute("data-laolao-mode");
    delete win().PinkieMetreBackstage;
  });

  it("is a clickable button with a colour dot in the composer controls, and shows gateway state", () => {
    const boot = startMetreBackstage(target(), () => t, true);
    expect(band()?.tagName).toBe("BUTTON");
    expect(band()?.parentElement?.className).toBe("agent-chat__composer-controls");
    expect(band()?.querySelector("i")).not.toBeNull();
    expect(band()?.dataset.tone).toBe("ok");
    expect(band()?.textContent).toBe("");
    window.dispatchEvent(new Event("pinkie:sidebar-gateway-lost"));
    expect(band()?.textContent).toBe("网关 断了");
    expect(band()?.dataset.tone).toBe("fail");
    window.dispatchEvent(new Event("pinkie:sidebar-gateway-ready"));
    expect(band()?.textContent).toBe("");
    boot?.dispose();
  });

  it("flags an unsynced run only after the 3s grace window, without a sync button", () => {
    const boot = startMetreBackstage(target(), () => t, true);
    chat("delta");
    runView({ active: false });
    expect(band()?.textContent).toBe("");
    t += 3500;
    boot?.paint();
    expect(band()?.textContent).toBe("不同步 · 同步");
    expect(band()?.querySelector("button")).toBeNull();
    chat("final");
    expect(band()?.textContent).toBe("");
    boot?.dispose();
  });

  it("keeps queue depth in the band", () => {
    const boot = startMetreBackstage(target(), () => t, true);
    boot?.setQueue(2);
    expect(band()?.textContent).toBe("排队 2");
    expect(band()?.dataset.tone).toBe("wait");
    boot?.setQueue(0);
    expect(band()?.textContent).toBe("");
    boot?.dispose();
  });

  it("removes the band outside metre mode and stops the 1s repaint", () => {
    const boot = startMetreBackstage(target(), () => t, false);
    expect(band()).not.toBeNull();
    expect(vi.getTimerCount()).toBe(1);
    document.documentElement.setAttribute("data-laolao-mode", "pinkie");
    window.dispatchEvent(new Event("laolao:modechange"));
    expect(band()).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    window.dispatchEvent(new Event("laolao:modechange"));
    expect(band()).not.toBeNull();
    expect(vi.getTimerCount()).toBe(1);
    boot?.dispose();
    expect(band()).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("is inert when the legacy window.PinkieMetreBackstage is present, and only reads it", () => {
    win().PinkieMetreBackstage = Object.freeze({});
    expect(startMetreBackstage(target())).toBeNull();
    expect(band()).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("ignores the old wrong global name and publishes nothing", () => {
    const wrong = ["_", "_pinkieMetreBackstage"].join("");
    win()[wrong] = {};
    const before = Object.keys(window).filter((k) => /metre/i.test(k));
    const boot = startMetreBackstage(target());
    expect(boot).not.toBeNull();
    expect(Object.keys(window).filter((k) => /metre/i.test(k))).toEqual(before);
    expect(Object.hasOwn(window, "PinkieMetreBackstage")).toBe(false);
    boot?.dispose();
    delete win()[wrong];
  });
});
