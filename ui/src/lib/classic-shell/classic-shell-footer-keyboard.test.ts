/* @vitest-environment jsdom */

import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createClassicShellFooter } from "./classic-shell-footer.ts";

let footer: ReturnType<typeof createClassicShellFooter> | undefined;
const activated = vi.fn((event: Event) => {
  event.preventDefault();
  event.stopImmediatePropagation();
});

function setup(host = "sidebar-footer-actions") {
  document.body.innerHTML = [
    '<aside class="sidebar"><nav class="sidebar-nav"><span class="nav-item--home">概览</span>',
    '<section class="nav-section nav-section--more"><div class="nav-section__items">',
    '<span class="nav-item">甲页</span><span class="nav-item">乙页</span></div></section></nav>',
    '<div class="sidebar-shell__footer"><div class="' + host + '">',
    '<button aria-label="文档" disabled></button></div></div></aside>',
    '<button id="outside">其他</button>',
  ].join("");
  const controller = createClassicShellFooter({
    win: window as unknown as Window & Record<string, unknown>,
    doc: document,
  });
  footer = controller;
  controller.ensureFooterMenu("chat");
  const trigger = document.querySelector<HTMLButtonElement>(".laolao-footer-more")!;
  const menu = document.querySelector<HTMLElement>(".laolao-footer-overflow")!;
  // Only navigate these inert fixtures. Block and fail any menu-item activation.
  menu.addEventListener("click", activated, true);
  const outside = document.querySelector<HTMLButtonElement>("#outside")!;
  const open = (detail = 0) => {
    trigger.focus();
    trigger.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail }));
    expect(menu.hidden).toBe(false);
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    return Array.from(menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'));
  };
  return { controller, trigger, menu, outside, open };
}

function key(name: string, options: KeyboardEventInit = {}) {
  const event = new KeyboardEvent("keydown", {
    key: name,
    bubbles: true,
    cancelable: true,
    ...options,
  });
  document.activeElement!.dispatchEvent(event);
  return event.defaultPrevented;
}

beforeEach(() => {
  // jsdom has no layout engine. Model rendered button boxes here; the
  // independent Chromium suite verifies the real getClientRects behavior.
  vi.spyOn(HTMLElement.prototype, "getClientRects").mockImplementation(
    function (this: HTMLElement) {
      const style = getComputedStyle(this);
      const boxes =
        this.hidden || style.display === "none" || style.display === "contents"
          ? []
          : [new DOMRect(0, 0, 100, 20)];
      return boxes as unknown as DOMRectList;
    },
  );
});

afterEach(() => {
  footer?.dispose();
  vi.restoreAllMocks();
  footer = undefined;
  document.body.replaceChildren();
  const count = activated.mock.calls.length;
  activated.mockClear();
  expect(count).toBe(0);
});

it.each(["sidebar-footer-actions", "sidebar-footer-bar"])(
  "focuses the first enabled item on keyboard open and returns on Escape in %s",
  (host) => {
    const { trigger, menu, open } = setup(host);
    const [disabled, first] = open();
    expect(disabled?.disabled).toBe(true);
    expect(menu.querySelector('[role="separator"]')).not.toBeNull();
    expect(document.activeElement).toBe(first);
    expect(key("Escape")).toBe(true);
    expect(document.activeElement).toBe(trigger);
    expect(menu.hidden).toBe(true);
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    const reopened = open();
    expect(reopened[1]).not.toBe(first);
    expect(document.activeElement).toBe(reopened[1]);
  },
);

it("opens the footer menu on trigger arrows, and Tab restores focus before closing", () => {
  const { trigger, menu } = setup();
  trigger.focus();
  expect(key("ArrowUp")).toBe(true);
  const rows = [...menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:enabled')];
  expect(menu.hidden).toBe(false);
  expect(document.activeElement).toBe(rows.at(-1));
  expect(key("Tab")).toBe(false);
  expect(menu.hidden).toBe(true);
  expect(document.activeElement).toBe(trigger);
  expect(key("ArrowDown")).toBe(true);
  expect(document.activeElement).toBe(menu.querySelector('[role="menuitem"]:enabled'));
  expect(key("Escape", { isComposing: true })).toBe(false);
  expect(menu.hidden).toBe(false);
});

it("wraps within available rows, skipping separators, disabled and hidden items", () => {
  const { open } = setup();
  const [, first, middle, last] = open();
  first!.focus();
  for (const [name, expected] of [
    ["ArrowDown", middle],
    ["End", last],
    ["ArrowDown", first],
    ["ArrowUp", last],
    ["Home", first],
  ] as const) {
    expect(key(name)).toBe(true);
    expect(document.activeElement).toBe(expected);
  }
  middle!.hidden = true;
  key("ArrowDown");
  expect(document.activeElement).toBe(last);
  middle!.hidden = false;
  middle!.disabled = true;
  key("ArrowUp");
  expect(document.activeElement).toBe(first);
});

it("does not move focus for pointer opens, external opens or ordinary closes", () => {
  const { controller, trigger, outside, open } = setup();
  open(1);
  expect(document.activeElement).toBe(trigger);
  controller.closeFooterMenu();
  outside.focus();
  trigger.click();
  expect(document.activeElement).toBe(outside);
  controller.handlePointerDown(outside);
  expect(document.activeElement).toBe(outside);
});

it("leaves unrelated, modified, composing and already handled keys alone", () => {
  const { open } = setup();
  const [, first] = open();
  first!.focus();
  expect(key("ArrowRight")).toBe(false);
  expect(key("End", { ctrlKey: true })).toBe(false);
  expect(key("ArrowDown", { isComposing: true })).toBe(false);
  first!.addEventListener("keydown", (e) => e.preventDefault(), { once: true });
  key("ArrowDown");
  expect(document.activeElement).toBe(first);
});

it("does not override focus already moved by a target handler", () => {
  const { outside, open } = setup();
  const [, first] = open();
  first!.focus();
  first!.addEventListener("keydown", () => outside.focus(), { once: true });
  key("Escape");
  expect(document.activeElement).toBe(outside);
});

it("focuses the menu itself when keyboard-opened with all rows disabled", () => {
  const { trigger, menu, open } = setup();
  document.querySelector(".sidebar-nav")!.remove();
  const rows = open();
  expect(rows).toHaveLength(1);
  expect(rows[0]?.disabled).toBe(true);
  expect(document.activeElement).toBe(menu);
  expect(key("Escape")).toBe(true);
  expect(menu.hidden).toBe(true);
  expect(document.activeElement).toBe(trigger);
});

it("closes an orphaned menu when the live footer host disappears", () => {
  const { controller, menu, open, outside } = setup();
  open();
  outside.focus();
  document.querySelector(".sidebar-shell__footer")!.remove();
  controller.ensureFooterMenu("chat");
  expect(menu.hidden).toBe(true);
  expect(document.activeElement).toBe(outside);
});

it("keeps the open menu and restores Escape focus when the shell redraws its trigger", () => {
  const { trigger, controller, menu, open } = setup();
  const [, first] = open();
  first!.focus();
  trigger.remove();
  controller.ensureFooterMenu("chat");
  const replacement = document.querySelector<HTMLButtonElement>(".laolao-footer-more")!;
  expect(replacement).not.toBe(trigger);
  expect(menu.hidden).toBe(false);
  expect(replacement.getAttribute("aria-expanded")).toBe("true");
  expect(document.activeElement).toBe(first);
  expect(key("Escape")).toBe(true);
  expect(menu.hidden).toBe(true);
  expect(replacement.getAttribute("aria-expanded")).toBe("false");
  expect(document.activeElement).toBe(replacement);
});

it("preserves Metre keyboard toggle focus and does not intercept its navigation keys", () => {
  const { controller, trigger, menu, open, outside } = setup();
  controller.ensureFooterMenu("metre");
  trigger.focus();
  expect(key("ArrowDown")).toBe(false);
  expect(menu.hidden).toBe(true);
  open();
  expect(document.activeElement).toBe(trigger);
  expect(key("ArrowDown")).toBe(false);
  expect(key("Tab")).toBe(false);
  expect(menu.hidden).toBe(false);
  outside.focus();
  controller.closeFooterMenu();
  expect(document.activeElement).toBe(outside);
  expect(menu.hidden).toBe(true);
});

it("ignores a retained menu after the shell has created a new one", () => {
  const { controller, menu, open } = setup();
  const [, first] = open();
  menu.remove();
  controller.ensureFooterMenu("chat");
  document.body.append(menu);
  first!.focus();
  expect(key("ArrowDown")).toBe(false);
  expect(document.activeElement).toBe(first);
});

it("folds the footer's native pairing and theme controls before translation or topbar copies", () => {
  document.body.innerHTML = `
    <button id="top-theme" class="theme-mode-toggle" aria-label="Color mode: Dark"></button>
    <aside class="sidebar"><footer class="sidebar-shell__footer"><div class="sidebar-footer-bar">
      <openclaw-tooltip><button class="sidebar-pair-mobile" aria-label="Pair mobile device"></button></openclaw-tooltip>
      <span class="sidebar-mode-switch"><button class="theme-mode-toggle" aria-label="Color mode: Light"></button></span>
    </div></footer></aside>`;
  const original = document.querySelector<HTMLButtonElement>(".sidebar-pair-mobile")!;
  const click = vi.fn();
  original.addEventListener("click", click);
  footer = createClassicShellFooter({ win: window, doc: document });
  footer.ensureFooterMenu("chat");
  expect(original.parentElement?.dataset.laolaoFooterSecondary).toBe("1");
  expect(
    document.querySelector<HTMLElement>(".sidebar-mode-switch")?.dataset.laolaoFooterSecondary,
  ).toBe("1");
  expect(
    document.querySelector<HTMLElement>("#top-theme")?.dataset.laolaoFooterSecondary,
  ).toBeUndefined();
  document.querySelector<HTMLButtonElement>(".laolao-footer-more")!.click();
  expect(document.querySelector('[data-action="theme"]')?.textContent).toContain("浅色");
  document.querySelector<HTMLButtonElement>('[data-action="pair"]')!.click();
  expect(click).toHaveBeenCalledTimes(1);
});
