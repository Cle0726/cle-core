/* @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { deepActiveElement } from "../a11y/keyboard-guard.js";
import "./metre-app.js";

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

function press(target: EventTarget, key: string, ctrlKey = false): KeyboardEvent {
  const event = new KeyboardEvent("keydown", {
    key,
    ctrlKey,
    bubbles: true,
    composed: true,
    cancelable: true,
  });
  target.dispatchEvent(event);
  return event;
}

async function mount() {
  let narrow = false;
  const sizes = Object.assign(new EventTarget(), { media: "(max-width: 919px)" });
  Object.defineProperty(sizes, "matches", { get: () => narrow });
  vi.stubGlobal("matchMedia", vi.fn(() => sizes));
  const app = document.createElement("metre-app");
  document.body.append(app);
  await app.updateComplete;
  const bar = app.shadowRoot!.querySelector("metre-topbar")!;
  await bar.updateComplete;
  const button = (label: string) =>
    bar.shadowRoot!.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
  async function setNarrow(value: boolean): Promise<void> {
    narrow = value;
    sizes.dispatchEvent(Object.assign(new Event("change"), { matches: narrow }));
    await app.updateComplete;
    const shell = app.shadowRoot!.querySelector("metre-live-layout")!;
    await shell.updateComplete;
    expect(shell.getAttribute("split-mode")).toBe(narrow ? "overlay" : "dock");
  }
  return { app, button, setNarrow };
}

describe("live dialog focus ownership in dock/overlay layouts", () => {
  it("does not take focus back when a close handler has picked another destination", async () => {
    const opener = document.createElement("button");
    const movedTo = document.createElement("button");
    const help = document.createElement("metre-shortcuts-help");
    document.body.append(opener, help, movedTo);
    opener.focus();
    help.open = true;
    await help.updateComplete;
    const closer = help.shadowRoot!.querySelector<HTMLButtonElement>(".close-button")!;
    expect(deepActiveElement()).toBe(closer);
    help.addEventListener("close-requested", () => {
      help.open = false;
      movedTo.focus();
    });
    expect(press(closer, "Escape").defaultPrevented).toBe(true);
    await help.updateComplete;
    expect(deepActiveElement()).toBe(movedTo);
  });
  it("focuses Help's Close button when the focused topbar shortcut button opens it", async () => {
    const { app, button } = await mount();
    const opener = button("快捷键一览");
    opener.focus();
    opener.click();
    await app.updateComplete;
    const help = app.shadowRoot!.querySelector("metre-shortcuts-help")!;
    await help.updateComplete;
    await Promise.resolve();

    expect(deepActiveElement()).toBe(help.shadowRoot!.querySelector(".close-button"));
  });

  it.each(["topbar", "keyboard"] as const)(
    "returns Help's focus to the actual %s opener after a layout change and Escape",
    async (how) => {
      const { app, button, setNarrow } = await mount();
      const opener = button(how === "topbar" ? "快捷键一览" : "切换日/夜主题");
      opener.focus();
      if (how === "topbar") {
        opener.click();
      } else {
        expect(press(opener, "?").defaultPrevented).toBe(true);
      }
      await app.updateComplete;
      const help = app.shadowRoot!.querySelector("metre-shortcuts-help")!;
      await help.updateComplete;
      const closer = help.shadowRoot!.querySelector<HTMLButtonElement>(".close-button")!;
      // Establish a genuine in-dialog focus even when testing a baseline without initial focus.
      closer.focus();
      expect(deepActiveElement()).toBe(closer);

      await setNarrow(true);
      expect(app.shadowRoot!.querySelector("metre-shortcuts-help")).toBe(help);
      expect(deepActiveElement()).toBe(closer);
      expect(press(closer, "Escape").defaultPrevented).toBe(true);
      await app.updateComplete;
      await Promise.resolve();
      expect(app.shadowRoot!.querySelector("metre-shortcuts-help")).toBeNull();
      expect(opener.isConnected).toBe(true);
      expect(deepActiveElement()).toBe(opener);
    },
  );

  it("returns Palette's focus to the original topbar control after a keyboard open and layout change", async () => {
    const { app, button, setNarrow } = await mount();
    await setNarrow(true);
    const opener = button("切换日/夜主题");
    opener.focus();
    expect(press(opener, "k", true).defaultPrevented).toBe(true);
    await app.updateComplete;
    const palette = app.shadowRoot!.querySelector("metre-command-palette")!;
    await palette.updateComplete;
    const field = palette.shadowRoot!.querySelector("input")!;
    expect(deepActiveElement()).toBe(field);

    await setNarrow(false);
    expect(app.shadowRoot!.querySelector("metre-command-palette")).toBe(palette);
    expect(deepActiveElement()).toBe(field);
    expect(press(field, "Escape").defaultPrevented).toBe(true);
    await app.updateComplete;
    await Promise.resolve();
    expect(app.shadowRoot!.querySelector("metre-command-palette")).toBeNull();
    expect(opener.isConnected).toBe(true);
    expect(deepActiveElement()).toBe(opener);
  });
});
