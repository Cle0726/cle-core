import { afterEach, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { DOM_WATCH_API } from "../dom-watch/dom-watch-boot.ts";
import { installClassicShell } from "./classic-shell-boot.ts";

const menuSelector = ".laolao-footer-overflow";
const triggerSelector = ".laolao-footer-more";
const first = menuSelector + ' [data-action="memory"]';
const last = menuSelector + ' [data-action="docs"]';
const activated = vi.fn((event: Event) => {
  event.preventDefault();
  event.stopImmediatePropagation();
});
let cleanup: (() => void) | undefined;

async function open(enabled = true, mode = "chat") {
  const root = document.documentElement;
  const previousMode = root.getAttribute("data-laolao-mode");
  const previousFlag = root.getAttribute("data-laolao-classic-shell");
  const previousPinkie = Reflect.get(window, "Pinkie");
  const fixture = document.createElement("div");
  fixture.className = "shell";
  fixture.innerHTML = `
    <button id="z5-before">Before footer</button>
    <footer class="sidebar-shell__footer"><div class="sidebar-footer-bar">
      <button class="theme-mode-toggle" aria-label="配色：浅色" disabled>Theme</button>
      <button aria-label="文档" ${enabled ? "" : "disabled"}>Docs</button>
      <button class="laolao-memory-entry" ${enabled ? "" : "disabled"}>Memory</button>
    </div></footer>
    <button id="z5-after">After footer</button>`;
  const style = document.createElement("style");
  style.textContent =
    '.sidebar-shell__footer [data-laolao-footer-secondary="1"] { display: none; }';
  document.head.append(style);
  root.setAttribute("data-laolao-mode", mode);
  Reflect.set(window, "Pinkie", { domWatch: DOM_WATCH_API });
  document.body.append(fixture);
  const block = (event: Event) => {
    if ((event.target as Element | null)?.closest(".laolao-footer-overflow [role=menuitem]")) {
      activated(event);
    }
  };
  for (const name of ["click", "auxclick", "pointerdown"]) {
    document.addEventListener(name, block, true);
  }
  for (const original of fixture.querySelectorAll(".sidebar-footer-bar button")) {
    original.addEventListener("click", activated);
  }
  const shell = installClassicShell();
  cleanup = () => {
    shell?.dispose();
    for (const name of ["click", "auxclick", "pointerdown"]) {
      document.removeEventListener(name, block, true);
    }
    fixture.remove();
    style.remove();
    if (previousPinkie === undefined) {
      Reflect.deleteProperty(window, "Pinkie");
    } else {
      Reflect.set(window, "Pinkie", previousPinkie);
    }
    for (const [name, value] of [
      ["data-laolao-mode", previousMode],
      ["data-laolao-classic-shell", previousFlag],
    ] as const) {
      if (value === null) {
        root.removeAttribute(name);
      } else {
        root.setAttribute(name, value);
      }
    }
  };
  expect(shell).not.toBeNull();
  shell!.publicApi.render();
  await vi.waitFor(() => expect(document.querySelector(triggerSelector)).not.toBeNull());
  return {
    trigger: () => document.querySelector<HTMLButtonElement>(triggerSelector)!,
    menu: () => document.querySelector<HTMLElement>(menuSelector)!,
    press: (key: string) => userEvent.keyboard(key),
    focusIs: (selector: string) => expect(document.activeElement?.matches(selector)).toBe(true),
    clickTrigger: () => page.getByRole("button", { name: "更多工具", exact: true }).click(),
  };
}

async function fromTrigger(h: Awaited<ReturnType<typeof open>>, key: string) {
  h.trigger().focus();
  await h.press(key);
}

afterEach(() => {
  cleanup?.();
  cleanup = undefined;
  const activations = activated.mock.calls.length;
  activated.mockClear();
  expect(activations).toBe(0);
});

it("opens on Enter, wraps enabled rows and returns Escape focus", async () => {
  const h = await open();
  await fromTrigger(h, "{Enter}");
  expect(h.trigger().getAttribute("aria-expanded")).toBe("true");
  h.focusIs(first);
  for (const [key, target] of [
    ["{ArrowDown}", last],
    ["{ArrowDown}", first],
    ["{End}", last],
    ["{Home}", first],
    ["{ArrowUp}", last],
  ]) {
    await h.press(key);
    h.focusIs(target);
  }
  await h.press("{Escape}");
  expect(h.menu().hidden).toBe(true);
  expect(h.trigger().getAttribute("aria-expanded")).toBe("false");
  h.focusIs(triggerSelector);
});

it("opens down/up at opposite edges and lets native Tab continue", async () => {
  const h = await open();
  await fromTrigger(h, "{ArrowDown}");
  h.focusIs(first);
  await h.press("{Tab}");
  expect(h.menu().hidden).toBe(true);
  h.focusIs("#z5-after");
  await fromTrigger(h, "{ArrowUp}");
  h.focusIs(last);
  await h.press("{Shift>}{Tab}{/Shift}");
  expect(h.menu().hidden).toBe(true);
  h.focusIs("#z5-before");
});

it("opens on Space without intercepting composing, 229 or handled Escape", async () => {
  const h = await open();
  await fromTrigger(h, " ");
  h.focusIs(first);
  for (const kind of ["composing", "legacy", "handled"]) {
    const row = document.querySelector<HTMLElement>(first)!;
    const event = new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
      isComposing: kind === "composing",
    });
    if (kind === "legacy") {
      Object.defineProperty(event, "keyCode", { value: 229 });
    }
    if (kind === "handled") {
      event.preventDefault();
    }
    row.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(kind === "handled");
    h.focusIs(first);
    expect(h.menu().hidden).toBe(false);
  }
  await h.press("{Escape}");
  expect(h.menu().hidden).toBe(true);
});

it("pointer and scripted opens preserve outside focus on light-dismiss", async () => {
  const h = await open();
  await h.clickTrigger();
  document.querySelector<HTMLButtonElement>("#z5-after")!.focus();
  await h.press("{Escape}");
  expect(h.menu().hidden).toBe(true);
  h.focusIs("#z5-after");
  await h.clickTrigger();
  await page.getByRole("button", { name: "Before footer", exact: true }).click();
  expect(h.menu().hidden).toBe(true);
  h.focusIs("#z5-before");
  document.querySelector<HTMLButtonElement>("#z5-after")!.focus();
  h.trigger().click();
  expect(h.menu().hidden).toBe(false);
  h.focusIs("#z5-after");
  await h.press("{Escape}");
  expect(h.menu().hidden).toBe(true);
  h.focusIs("#z5-after");
});

it("all-disabled rows focus the menu for all keyboard open paths and return on Escape", async () => {
  const h = await open(false);
  for (const key of ["{ArrowDown}", "{ArrowUp}", "{Enter}", " "]) {
    await fromTrigger(h, key);
    h.focusIs(menuSelector);
    await h.press("{Escape}");
    expect(h.menu().hidden).toBe(true);
    h.focusIs(triggerSelector);
  }
});

it("restores Escape focus after a shell redraw replaces the trigger", async () => {
  const h = await open();
  await fromTrigger(h, " ");
  const former = h.trigger();
  former.remove();
  window.dispatchEvent(new PopStateEvent("popstate"));
  await vi.waitFor(() => expect(h.trigger()).not.toBeNull());
  expect(h.trigger()).not.toBe(former);
  expect(h.trigger().getAttribute("aria-expanded")).toBe("true");
  await h.press("{Escape}");
  expect(h.menu().hidden).toBe(true);
  h.focusIs(triggerSelector);
});

it("skips hidden, inert and non-box rows and has a no-item navigation path", async () => {
  const h = await open();
  await h.clickTrigger();
  const hidden = document.querySelector<HTMLElement>(first)!;
  const inert = document.querySelector<HTMLElement>(last)!;
  hidden.hidden = true;
  inert.inert = true;
  await fromTrigger(h, "{ArrowDown}");
  h.focusIs(menuSelector);
  inert.inert = false;
  await h.press("{Home}");
  h.focusIs(last);
  await h.press("{ArrowDown}");
  h.focusIs(last);
  // CSS display:contents leaves visibility visible but there is no focusable box.
  await h.press("{Escape}");
  await h.clickTrigger();
  document.querySelector<HTMLElement>(first)!.style.display = "contents";
  await fromTrigger(h, "{ArrowDown}");
  h.focusIs(last);
  await h.press("{Escape}");
  h.focusIs(triggerSelector);
});

it("Metre retains its old navigation and handled/composing Escape path", async () => {
  const h = await open(true, "metre");
  await fromTrigger(h, "{ArrowDown}");
  expect(h.menu().hidden).toBe(true);
  await fromTrigger(h, "{Enter}");
  expect(h.menu().hidden).toBe(false);
  h.focusIs(triggerSelector);
  await h.press("{ArrowDown}");
  h.focusIs(triggerSelector);
  await h.press("{Tab}");
  h.focusIs("#z5-after");
  expect(h.menu().hidden).toBe(false);
  await h.press("{Escape}");
  expect(h.menu().hidden).toBe(true);
  h.focusIs("#z5-after");
  await h.clickTrigger();
  const outside = document.querySelector<HTMLButtonElement>("#z5-after")!;
  outside.focus();
  const event = new KeyboardEvent("keydown", {
    key: "Escape",
    bubbles: true,
    cancelable: true,
    isComposing: true,
  });
  event.preventDefault();
  outside.dispatchEvent(event);
  expect(h.menu().hidden).toBe(true);
  h.focusIs("#z5-after");
});
