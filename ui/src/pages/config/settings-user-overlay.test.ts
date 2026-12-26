/* @vitest-environment jsdom */
import { html } from "lit";
import { expect, it, vi } from "vitest";
import { SettingsUserOverlay } from "./settings-user-overlay.ts";

it("mounts one body-level quick settings root below the current header and tracks resize", () => {
  const page = document.createElement("div");
  const header = document.createElement("section");
  header.className = "content-header";
  page.append(header);
  document.body.append(page);
  const bounds = vi.spyOn(header, "getBoundingClientRect").mockReturnValue({
    left: 290,
    width: 700,
    bottom: 120,
  } as DOMRect);
  const overlay = new SettingsUserOverlay(page);
  try {
    overlay.sync(html`<button>Common</button>`);
    const root = document.querySelector<HTMLElement>(".pinkie-native-settings-overlay")!;
    expect(root.parentElement).toBe(document.body);
    expect(page.hasAttribute("data-pinkie-native-settings")).toBe(true);
    expect(root.style.left).toBe("290px");
    expect(root.style.width).toBe("700px");
    expect(root.style.top).toBe("130px");
    bounds.mockReturnValue({ left: 10, width: 370, bottom: 80 } as DOMRect);
    window.dispatchEvent(new Event("resize"));
    expect(root.style.left).toBe("10px");
    expect(root.style.width).toBe("370px");
    expect(root.style.top).toBe("90px");
    overlay.sync(html`<button>Updated</button>`);
    expect(document.querySelectorAll(".pinkie-native-settings-overlay")).toHaveLength(1);
    expect(root.textContent).toBe("Updated");
    overlay.dispose();
    expect(root.isConnected).toBe(false);
    expect(page.hasAttribute("data-pinkie-native-settings")).toBe(false);
  } finally {
    overlay.dispose();
    page.remove();
  }
});

it("never mounts or keeps a native overlay if legacy settings claim ownership", () => {
  const page = document.createElement("div");
  const header = document.createElement("div");
  header.className = "content-header";
  page.append(header);
  document.body.append(page);
  const target = window as Window & { __laolaoUserSettingsPageLoaded?: boolean };
  const overlay = new SettingsUserOverlay(page);
  try {
    overlay.sync(html`Native`);
    expect(document.querySelector(".pinkie-native-settings-overlay")).not.toBeNull();
    target["__laolaoUserSettingsPageLoaded"] = true;
    overlay.sync(html`Legacy wins`);
    expect(document.querySelector(".pinkie-native-settings-overlay")).toBeNull();
    expect(page.hasAttribute("data-pinkie-native-settings")).toBe(false);
  } finally {
    delete target["__laolaoUserSettingsPageLoaded"];
    overlay.dispose();
    page.remove();
  }
});

it("tracks delayed header displacement through one shared poll and stops it on ownership or route exit", () => {
  const page = document.createElement("div");
  const header = document.createElement("section");
  header.className = "content-header";
  page.append(header);
  document.body.append(page);
  const bounds = vi.spyOn(header, "getBoundingClientRect").mockReturnValue({
    left: 10,
    width: 700,
    bottom: 100,
  } as DOMRect);
  const previousPinkie = Reflect.get(window, "Pinkie");
  const handlers: Array<() => void> = [];
  const stops: Array<ReturnType<typeof vi.fn>> = [];
  const poll = vi.fn((handler: () => void, _ms: number) => {
    const stop = vi.fn();
    handlers.push(handler);
    stops.push(stop);
    return { stop };
  });
  Reflect.set(window, "Pinkie", { domWatch: { poll } });
  const overlay = new SettingsUserOverlay(page);
  try {
    overlay.sync(html`One`);
    overlay.sync(html`Two`);
    expect(poll).toHaveBeenCalledTimes(1);
    expect(poll.mock.calls[0]?.[1]).toBe(1000);
    const root = document.querySelector<HTMLElement>(".pinkie-native-settings-overlay")!;
    window.dispatchEvent(new Event("resize"));
    // A preceding header/rail may finish reflow after the resize event. The
    // header's own width and height have not changed, so RO won't fire again.
    bounds.mockReturnValue({ left: 10, width: 700, bottom: 114 } as DOMRect);
    expect(root.style.top).toBe("110px");
    handlers[0]?.();
    expect(root.style.top).toBe("124px");
    Reflect.set(window, "__laolaoUserSettingsPageLoaded", true);
    overlay.sync(html`Legacy owns`);
    expect(stops[0]).toHaveBeenCalledTimes(1);
    expect(root.isConnected).toBe(false);
    Reflect.deleteProperty(window, "__laolaoUserSettingsPageLoaded");
    overlay.sync(html`Re-enter`);
    expect(poll).toHaveBeenCalledTimes(2);
    overlay.dispose();
    expect(stops[1]).toHaveBeenCalledTimes(1);
    handlers.forEach((handler) => handler());
    expect(document.querySelector(".pinkie-native-settings-overlay")).toBeNull();
  } finally {
    Reflect.deleteProperty(window, "__laolaoUserSettingsPageLoaded");
    if (previousPinkie === undefined) {
      Reflect.deleteProperty(window, "Pinkie");
    } else {
      Reflect.set(window, "Pinkie", previousPinkie);
    }
    overlay.dispose();
    page.remove();
  }
});
