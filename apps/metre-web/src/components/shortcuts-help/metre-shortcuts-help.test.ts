// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import "./metre-shortcuts-help.js";
import type { MetreShortcutsHelp } from "./metre-shortcuts-help.js";

function mountDialog(): MetreShortcutsHelp {
  const el = document.createElement("metre-shortcuts-help") as MetreShortcutsHelp;
  document.body.appendChild(el);
  return el;
}

describe("metre-shortcuts-help", () => {
  let el: MetreShortcutsHelp;

  beforeEach(() => {
    el = mountDialog();
  });

  afterEach(() => {
    el.remove();
  });

  it("renders nothing while closed", async () => {
    await el.updateComplete;
    expect(el.shadowRoot?.querySelector(".backdrop")).toBeNull();
  });

  it("renders an accessible dialog once opened", async () => {
    el.open = true;
    await el.updateComplete;
    const dialog = el.shadowRoot?.querySelector(".dialog");
    expect(dialog).not.toBeNull();
    expect(dialog?.getAttribute("role")).toBe("dialog");
    expect(dialog?.getAttribute("aria-modal")).toBe("true");
  });

  it.each([false, true])("contains Tab on the open sheet's only control (shift=%s)", async (shiftKey) => {
    el.open = true;
    await el.updateComplete;
    const root = el.shadowRoot!;
    const close = root.querySelector<HTMLButtonElement>(".close-button")!;
    expect(root.querySelectorAll("button, a[href], input, select, textarea, [tabindex]")).toHaveLength(1);
    expect(root.activeElement).toBe(close);
    let closeRequests = 0;
    el.addEventListener("close-requested", () => closeRequests++);

    const key = new KeyboardEvent("keydown", { key: "Tab", shiftKey, bubbles: true, cancelable: true });
    close.dispatchEvent(key);
    expect(key.defaultPrevented).toBe(true);
    expect(root.activeElement).toBe(close);
    expect(closeRequests).toBe(0);
  });

  it("does not consume modified tabs, composition, or sheet scrolling keys", async () => {
    el.open = true;
    await el.updateComplete;
    const close = el.shadowRoot!.querySelector<HTMLButtonElement>(".close-button")!;
    const controls: KeyboardEventInit[] = [
      { key: "Tab", ctrlKey: true }, { key: "Tab", altKey: true }, { key: "Tab", metaKey: true },
      { key: "Tab", isComposing: true }, { key: "Tab", keyCode: 229 },
      { key: "PageDown" }, { key: "ArrowDown" },
    ];
    for (const init of controls) {
      const key = new KeyboardEvent("keydown", { ...init, bubbles: true, cancelable: true });
      close.dispatchEvent(key);
      expect(key.defaultPrevented).toBe(false);
    }
  });

  it("contains only Escape handled by the sheet itself", async () => {
    el.open = true;
    await el.updateComplete;
    const close = el.shadowRoot!.querySelector<HTMLButtonElement>(".close-button")!;
    let requests = 0;
    let escaped = 0;
    el.addEventListener("close-requested", () => requests++);
    el.addEventListener("keydown", () => escaped++);
    const escape = (init: KeyboardEventInit = {}) =>
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, composed: true, cancelable: true, ...init });

    close.dispatchEvent(escape({ isComposing: true }));
    close.dispatchEvent(escape({ keyCode: 229 }));
    const handled = escape();
    handled.preventDefault();
    close.dispatchEvent(handled);
    expect(requests).toBe(0);
    expect(escaped).toBe(3);

    const key = escape();
    close.dispatchEvent(key);
    expect(requests).toBe(1);
    expect(key.defaultPrevented).toBe(true);
    expect(escaped).toBe(3);
  });

  it("renders every group from the default cheat-sheet data", async () => {
    el.open = true;
    await el.updateComplete;
    const titles = Array.from(el.shadowRoot?.querySelectorAll(".group-title") ?? []).map(
      (node) => node.textContent?.trim(),
    );
    expect(titles.length).toBe(el.groups.length);
    expect(titles).toEqual(el.groups.map((group) => group.title));
  });

  it("renders every entry's description and at least one key per entry", async () => {
    el.open = true;
    await el.updateComplete;
    const entries = el.shadowRoot?.querySelectorAll(".entry") ?? [];
    const expectedCount = el.groups.reduce((sum, group) => sum + group.entries.length, 0);
    expect(entries.length).toBe(expectedCount);
    for (const entry of Array.from(entries)) {
      expect(entry.querySelector(".description")?.textContent?.trim().length).toBeGreaterThan(0);
      expect(entry.querySelectorAll("kbd").length).toBeGreaterThan(0);
    }
  });

  it("formats keys with the mac glyph set when platformOrUserAgent is mac", async () => {
    el.open = true;
    el.platformOrUserAgent = "MacIntel";
    await el.updateComplete;
    const firstEntryKeys = Array.from(
      el.shadowRoot?.querySelector(".entry .keys")?.querySelectorAll("kbd") ?? [],
    ).map((node) => node.textContent);
    expect(firstEntryKeys).toContain("⌘");
  });

  it("formats keys with the non-mac labels when platformOrUserAgent is Windows", async () => {
    el.open = true;
    el.platformOrUserAgent = "Win32";
    await el.updateComplete;
    const firstEntryKeys = Array.from(
      el.shadowRoot?.querySelector(".entry .keys")?.querySelectorAll("kbd") ?? [],
    ).map((node) => node.textContent);
    expect(firstEntryKeys).toContain("Ctrl");
    expect(firstEntryKeys).not.toContain("⌘");
  });

  it("dispatches close-requested when the close button is clicked", async () => {
    el.open = true;
    await el.updateComplete;
    let closeCount = 0;
    el.addEventListener("close-requested", () => {
      closeCount += 1;
    });
    const closeButton = el.shadowRoot?.querySelector<HTMLButtonElement>(".close-button");
    closeButton?.click();
    expect(closeCount).toBe(1);
  });

  it("dispatches close-requested when the backdrop is clicked directly", async () => {
    el.open = true;
    await el.updateComplete;
    let closeCount = 0;
    el.addEventListener("close-requested", () => {
      closeCount += 1;
    });
    const backdrop = el.shadowRoot?.querySelector<HTMLElement>(".backdrop");
    backdrop?.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true }));
    expect(closeCount).toBe(1);
  });

  it("does not dispatch close-requested when the dialog panel itself is clicked", async () => {
    el.open = true;
    await el.updateComplete;
    let closeCount = 0;
    el.addEventListener("close-requested", () => {
      closeCount += 1;
    });
    const dialog = el.shadowRoot?.querySelector<HTMLElement>(".dialog");
    dialog?.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true }));
    expect(closeCount).toBe(0);
  });

  it("carries no third-party brand name anywhere in its rendered shadow DOM", async () => {
    el.open = true;
    await el.updateComplete;
    const banned = /openclaw|claude|anthropic|gpt|openai|碧翠/i;
    expect(el.shadowRoot?.innerHTML).not.toMatch(banned);
  });
});
