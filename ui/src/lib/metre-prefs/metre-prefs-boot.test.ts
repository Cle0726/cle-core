/* @vitest-environment jsdom */

// K6 metre-prefs boot: the window.__pinkieMetrePrefsNative flag the legacy
// laolao-metre-prefs.js guard reads, and the real-window wiring of createMetrePrefs.
import { afterEach, describe, expect, it, vi } from "vitest";
import { NATIVE_FLAG, installMetrePrefs } from "./metre-prefs-boot.ts";
import type { MetrePrefs } from "./metre-prefs.ts";

const S = "pinkie-user-settings__";
const win = window as unknown as Record<string, unknown>;
let installed: MetrePrefs | null = null;

function settingsHost(): HTMLElement {
  const host = document.createElement("div");
  host.id = "laolao-user-settings";
  const scroll = document.createElement("div");
  scroll.className = `${S}scroll`;
  host.append(scroll);
  document.body.append(host);
  return scroll;
}

afterEach(() => {
  installed?.detach();
  installed = null;
  delete win[NATIVE_FLAG];
  delete win.Pinkie;
  document.body.replaceChildren();
  document.documentElement.removeAttribute("data-laolao-mode");
  window.localStorage.clear();
  vi.restoreAllMocks();
});

describe("installMetrePrefs", () => {
  it("raises a read-only, non-enumerable window.__pinkieMetrePrefsNative before attaching", () => {
    const seen: boolean[] = [];
    const add = window.addEventListener.bind(window);
    vi.spyOn(window, "addEventListener").mockImplementation((...args) => {
      seen.push(Object.hasOwn(window, NATIVE_FLAG));
      return add(...(args as Parameters<typeof window.addEventListener>));
    });
    installed = installMetrePrefs();
    expect(installed).not.toBeNull();
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every(Boolean)).toBe(true);
    const desc = Object.getOwnPropertyDescriptor(window, NATIVE_FLAG);
    expect(desc).toMatchObject({ value: true, writable: false, enumerable: false });
  });

  it("is inert when the flag is already raised or there is no document", () => {
    win[NATIVE_FLAG] = true;
    const add = vi.spyOn(window, "addEventListener");
    expect(installMetrePrefs()).toBeNull();
    expect(add).not.toHaveBeenCalled();
    expect(installMetrePrefs({} as Record<string, unknown>)).toBeNull();
  });

  it("mounts one 对话 card into the settings sheet on pinkie:settings-ready", () => {
    installed = installMetrePrefs();
    const scroll = settingsHost();
    window.dispatchEvent(new CustomEvent("pinkie:settings-ready", { detail: scroll }));
    expect(scroll.querySelectorAll(".pk-metre-prefs")).toHaveLength(1);
    expect(installed?.state.card?.isConnected).toBe(true);
  });

  it("polls through window.Pinkie.domWatch at 1200ms, like the injection", () => {
    const poll = vi.fn();
    win.Pinkie = { domWatch: { poll } };
    installed = installMetrePrefs();
    expect(poll).toHaveBeenCalledTimes(1);
    expect(poll.mock.calls[0]?.[1]).toBe(1200);
  });

  it("looks up window.Pinkie.metreSuggest when the 下一句建议 switch is used, not at install", () => {
    installed = installMetrePrefs();
    const scroll = settingsHost();
    window.dispatchEvent(new CustomEvent("pinkie:settings-ready", { detail: scroll }));
    const check = vi.fn();
    win.Pinkie = { metreSuggest: { check } };
    const off = scroll.querySelector<HTMLButtonElement>('[data-suggest="off"]');
    expect(off?.textContent).toBe("关");
    off?.click();
    expect(check).toHaveBeenCalledTimes(1);
    expect(window.localStorage.getItem("pinkie.metre.prefs.nextSuggest")).toBe("off");
  });
});
