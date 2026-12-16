// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { deepActiveElement } from "../../a11y/keyboard-guard.js";
import { classifyShortcutAction } from "../../a11y/shortcut-router.js";
import "./metre-shortcuts-help.js";

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

async function openHelp(platform: string, pointerOpener: HTMLButtonElement | null = null) {
  // Exercise the same default navigator path as a real sheet, not a property override.
  vi.spyOn(navigator, "platform", "get").mockReturnValue(platform);
  const help = document.createElement("metre-shortcuts-help");
  help.pointerOpener = pointerOpener;
  help.open = true;
  document.body.append(help);
  await help.updateComplete;
  await Promise.resolve();
  return help;
}

describe("shortcut labels match the keys accepted by the workspace", () => {
  it.each([
    ["MacIntel", "⌘", "⌃", "⇧"],
    ["iPad", "⌘", "⌃", "⇧"],
    ["iPhone", "⌘", "⌃", "⇧"],
    ["Win32", "Ctrl", "Ctrl", "Shift"],
    ["Linux x86_64", "Ctrl", "Ctrl", "Shift"],
    ["Android", "Ctrl", "Ctrl", "Shift"],
  ])("shows usable navigation and help keys on %s", async (platform, mod, ctrl, shift) => {
    const help = await openHelp(platform);
    const labels = Array.from(help.shadowRoot!.querySelectorAll(".entry"), (row) =>
      Array.from(row.querySelectorAll("kbd"), (key) => key.textContent),
    );
    const chords = [
      [[mod, "/"], "shortcut-help"],
      [[mod, "B"], "toggle-sidebar"],
      [[mod, "K"], "command-palette"],
      [[mod, "F"], "find-in-thread"],
      [[mod, "1..9"], "jump-session"],
      [[ctrl, "Tab"], "cycle-session"],
      [[ctrl, shift, "Tab"], "cycle-session"],
    ] as const;
    for (const [keys, action] of chords) {
      expect(labels).toContainEqual(keys);
      const last = keys.at(-1)!;
      const modifiers = new Set<string>(keys.slice(0, -1));
      for (const key of last === "1..9" ? ["1", "9"] : [last]) {
        // Classification only: never dispatch shortcuts or activate workspace actions.
        const event = new KeyboardEvent("keydown", {
          key,
          metaKey: modifiers.has("⌘"),
          ctrlKey: modifiers.has("⌃") || modifiers.has("Ctrl"),
          shiftKey: modifiers.has("⇧") || modifiers.has("Shift"),
        });
        expect(classifyShortcutAction(event)).toBe(action);
      }
    }
  });
});

describe("help focus across keyboard and pointer entry", () => {
  it.each([
    { platform: "Win32", pointer: false, redirect: false },
    { platform: "MacIntel", pointer: false, redirect: true },
    { platform: "iPad", pointer: true, redirect: false },
    { platform: "iPhone", pointer: true, redirect: true },
  ])("respects the opener and host focus on $platform", async ({ platform, pointer, redirect }) => {
    const bar = document.createElement("div");
    const opener = document.createElement("button");
    bar.attachShadow({ mode: "open" }).append(opener);
    const destination = document.createElement("button");
    document.body.append(bar, destination);
    if (!pointer) {
      opener.focus();
    }
    const help = await openHelp(platform, pointer ? opener : null);
    const close = help.shadowRoot!.querySelector<HTMLButtonElement>(".close-button")!;
    expect(deepActiveElement()).toBe(close);
    help.addEventListener("close-requested", () => {
      help.open = false;
      if (redirect) {
        destination.focus();
      }
    });
    close.click();
    await help.updateComplete;
    await Promise.resolve();
    expect(deepActiveElement()).toBe(redirect ? destination : opener);
  });
});
