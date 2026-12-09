/* @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  installMetreBackstage,
  startMetreBackstage,
  type MetreBackstageTarget,
} from "./metre-backstage-boot.ts";

const target = () => window as unknown as MetreBackstageTarget;
const band = () => document.querySelector<HTMLElement>(".pk-metre-backstage");
const bands = () => [...document.querySelectorAll(".pk-metre-backstage")];
const text = () => band()?.textContent;
const host = () => document.querySelector(".agent-chat__composer-controls");
const runView = (live: unknown) =>
  window.dispatchEvent(new CustomEvent("pinkie:run-view", { detail: { live } }));
const chat = (state: string) =>
  window.dispatchEvent(
    new CustomEvent("pinkie:gateway-event", { detail: { event: "chat", payload: { state } } }),
  );
const setMode = (mode: string) => {
  document.documentElement.setAttribute("data-laolao-mode", mode);
  window.dispatchEvent(new Event("laolao:modechange"));
};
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
    vi.restoreAllMocks();
    vi.useRealTimers();
    document.body.innerHTML = "";
    document.documentElement.removeAttribute("data-laolao-mode");
    delete win().PinkieMetreBackstage;
  });

  it("is a non-interactive status element with a colour dot in the composer controls", () => {
    const boot = startMetreBackstage(target(), () => t, true);
    try {
      const el = band();
      expect(el?.tagName).toBe("SPAN");
      expect(el?.getAttribute("role")).toBe("status");
      expect(el?.hasAttribute("tabindex")).toBe(false);
      expect(el?.hasAttribute("aria-label")).toBe(false);
      expect(el?.querySelector("button, [role='button'], [tabindex]")).toBeNull();
      expect(el?.parentElement).toBe(host());
      expect(el?.querySelector("i")).not.toBeNull();
      expect(el?.dataset.tone).toBe("ok");
      expect(text()).toBe("");
      window.dispatchEvent(new Event("pinkie:sidebar-gateway-lost"));
      expect(text()).toBe("网关 断了");
      expect(band()?.dataset.tone).toBe("fail");
      window.dispatchEvent(new Event("pinkie:sidebar-gateway-ready"));
      expect(text()).toBe("");
    } finally {
      boot?.dispose();
    }
  });

  it("flags an unsynced run only after the 3s grace window, without the resync suffix", () => {
    const boot = startMetreBackstage(target(), () => t, true);
    try {
      chat("delta");
      runView({ active: false });
      expect(text()).toBe("");
      t += 3500;
      boot?.paint();
      expect(text()).toBe("不同步");
      expect(band()?.dataset.tone).toBe("fail");
      chat("final");
      expect(text()).toBe("");
    } finally {
      boot?.dispose();
    }
  });

  it("removes the band outside metre mode and stops the 1s repaint", () => {
    const boot = startMetreBackstage(target(), () => t, false);
    try {
      expect(band()).not.toBeNull();
      expect(vi.getTimerCount()).toBe(1);
      setMode("pinkie");
      expect(band()).toBeNull();
      expect(vi.getTimerCount()).toBe(0);
      setMode("metre");
      expect(band()).not.toBeNull();
      expect(vi.getTimerCount()).toBe(1);
    } finally {
      boot?.dispose();
    }
    expect(band()).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("is inert when the legacy window.PinkieMetreBackstage is present, and only reads it", () => {
    win().PinkieMetreBackstage = Object.freeze({});
    expect(startMetreBackstage(target())).toBeNull();
    expect(band()).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("is inert when a legacy .pk-metre-backstage band is already in the DOM", () => {
    const legacy = Object.assign(document.createElement("button"), {
      className: "pk-metre-backstage",
    });
    host()?.append(legacy);
    expect(startMetreBackstage(target())).toBeNull();
    expect(bands()).toEqual([legacy]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("stands down for good when the legacy global is published after start", () => {
    const boot = startMetreBackstage(target(), () => t, true);
    try {
      expect(band()).not.toBeNull();
      win().PinkieMetreBackstage = Object.freeze({});
      vi.advanceTimersByTime(1000);
      expect(band()).toBeNull();
      expect(vi.getTimerCount()).toBe(0);
      window.dispatchEvent(new Event("pinkie:sidebar-gateway-lost"));
      setMode("metre");
      expect(band()).toBeNull();
    } finally {
      boot?.dispose();
    }
  });

  it("stands down when a legacy band appears while it is outside metre mode", () => {
    document.documentElement.setAttribute("data-laolao-mode", "pinkie");
    const boot = startMetreBackstage(target(), () => t, true);
    try {
      expect(band()).toBeNull();
      const legacy = Object.assign(document.createElement("button"), {
        className: "pk-metre-backstage",
      });
      host()?.append(legacy);
      setMode("metre");
      vi.advanceTimersByTime(3000);
      expect(bands()).toEqual([legacy]);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      boot?.dispose();
    }
  });

  it("ignores the old wrong global name and publishes nothing", () => {
    // oxlint-disable-next-line no-underscore-dangle
    win().__pinkieMetreBackstage = {};
    const before = Object.keys(window).filter((k) => /metre/i.test(k));
    const boot = startMetreBackstage(target());
    try {
      expect(boot).not.toBeNull();
      expect(Object.keys(window).filter((k) => /metre/i.test(k))).toEqual(before);
      expect(Object.hasOwn(window, "PinkieMetreBackstage")).toBe(false);
    } finally {
      boot?.dispose();
      // oxlint-disable-next-line no-underscore-dangle
      delete win().__pinkieMetreBackstage;
    }
  });

  it("installMetreBackstage starts right away once the document is parsed and returns a disposer", () => {
    vi.spyOn(document, "readyState", "get").mockReturnValue("interactive");
    const off = installMetreBackstage(target());
    expect(band()).not.toBeNull();
    off();
    expect(band()).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("installMetreBackstage waits for DOMContentLoaded and keeps a gateway event sent before it", () => {
    const readyState = vi.spyOn(document, "readyState", "get").mockReturnValue("loading");
    const off = installMetreBackstage(target());
    try {
      expect(band()).toBeNull();
      window.dispatchEvent(new Event("pinkie:sidebar-gateway-lost"));
      readyState.mockReturnValue("interactive");
      document.dispatchEvent(new Event("DOMContentLoaded"));
      expect(text()).toBe("网关 断了");
    } finally {
      off();
    }
    expect(band()).toBeNull();
  });

  it("installMetreBackstage disposed before DOMContentLoaded never starts", () => {
    const readyState = vi.spyOn(document, "readyState", "get").mockReturnValue("loading");
    const off = installMetreBackstage(target());
    off();
    readyState.mockReturnValue("interactive");
    document.dispatchEvent(new Event("DOMContentLoaded"));
    expect(band()).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });
});
