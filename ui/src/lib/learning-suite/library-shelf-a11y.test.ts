// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, assert, describe, expect, it, vi } from "vitest";
import { installLearningLibrary, type LearningLibraryBridge } from "./learning-library-boot.ts";

let library: LearningLibraryBridge | null;
const calls: string[] = [];
afterEach(() => {
  library?.dispose();
  document.body.replaceChildren();
  delete document.documentElement.dataset.laolaoMode;
  expect(calls.splice(0).every((method) => method === "pinkie.learning.library.list")).toBe(true);
});

function control(selector: string) {
  const node = document.querySelector<HTMLElement>(selector);
  assert(node, selector);
  return node;
}

function mount() {
  document.documentElement.dataset.laolaoMode = "learning";
  document.body.innerHTML =
    '<div class="agent-chat__composer-actions"></div>' +
    '<aside class="pinkie-reader"><button>Reader control</button></aside>';
  const events = new EventTarget();
  const ticks: Array<() => void> = [];
  library = installLearningLibrary({
    document,
    location: new URL("https://example.invalid/"),
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
    __pinkieQuiet: { interval: (_name: string, tick: () => void) => ticks.push(tick) },
    __laolaoSidebar: {
      async gwRequest(method: string) {
        calls.push(method);
        if (method !== "pinkie.learning.library.list") {
          throw new Error("Only the synthetic shelf list is available");
        }
        return { books: [] };
      },
    },
  });
  assert(library);
  return {
    api: library,
    tick: ticks[0],
    entry: control(".pinkie-library-entry"),
    outside: control(".pinkie-reader button"),
    remount() {
      control(".agent-chat__composer-actions").replaceChildren();
      ticks[0]();
      return control(".pinkie-library-entry");
    },
  };
}

function activate(entry: HTMLElement) {
  entry.focus();
  entry.click();
  return control(".pinkie-library__search");
}

function escape(target: HTMLElement, init: KeyboardEventInit = {}) {
  const event = new KeyboardEvent("keydown", {
    key: "Escape",
    bubbles: true,
    cancelable: true,
    ...init,
  });
  target.dispatchEvent(event);
  return event;
}

describe("native learning shelf accessibility", () => {
  it("hands keyboard focus to search before the list settles and never pulls it back later", async () => {
    const { entry, outside } = mount();
    const search = activate(entry);
    expect(document.activeElement).toBe(search);
    outside.focus();
    await vi.waitFor(() => expect(document.querySelector(".pinkie-library__empty")).not.toBeNull());
    expect(document.activeElement).toBe(outside);
  });

  it("keeps the search focus outline above the general input reset", () => {
    const { entry } = mount();
    const style = document.createElement("style");
    style.textContent = readFileSync(
      resolve(import.meta.dirname, "../../styles/learning-library.css"),
      "utf8",
    );
    document.body.append(style);
    const search = activate(entry);
    search.focus();
    expect(getComputedStyle(search).outline).toContain("2px solid");
  });

  it("mirrors the open drawer on the replacement entry and restores that entry on Escape", () => {
    const { entry, remount } = mount();
    expect(entry.getAttribute("aria-expanded")).toBe("false");
    const search = activate(entry);
    search.focus();
    const current = remount();
    expect(current).not.toBe(entry);
    expect(current.getAttribute("aria-expanded")).toBe("true");
    expect(document.activeElement).toBe(search);
    expect(escape(search).defaultPrevented).toBe(true);
    expect(control(".pinkie-library").hidden).toBe(true);
    expect(current.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(current);
    expect(remount().getAttribute("aria-expanded")).toBe("false");
    expect(calls).toHaveLength(1);
  });

  it("returns focus from the close button", () => {
    const { entry } = mount();
    activate(entry);
    const close = control(".pinkie-library__close");
    close.focus();
    close.click();
    expect(document.activeElement).toBe(entry);
    expect(control(".pinkie-library").inert).toBe(true);
  });

  it.each(["consumed", "composing", "229"])("leaves %s Escape to its owner", (kind) => {
    const { entry } = mount();
    const search = activate(entry);
    search.focus();
    if (kind === "consumed") {
      search.addEventListener("keydown", (event) => event.preventDefault(), { once: true });
    }
    const event = escape(search, {
      isComposing: kind === "composing",
      keyCode: kind === "229" ? 229 : 27,
    });
    expect(control(".pinkie-library").hidden).toBe(false);
    expect(document.activeElement).toBe(search);
    expect(event.defaultPrevented).toBe(kind === "consumed");
  });

  it("does not move focus on pointer activation or steal it from a reader control on external close", () => {
    const { entry, outside } = mount();
    entry.focus();
    entry.dispatchEvent(new MouseEvent("click", { detail: 1 }));
    expect(document.activeElement).toBe(entry);
    outside.focus();
    control(".pinkie-library__close").click();
    expect(control(".pinkie-library").hidden).toBe(true);
    expect(document.activeElement).toBe(outside);
  });

  it("does not borrow the entry as the origin for a programmatic opening", async () => {
    const { api, entry, outside } = mount();
    activate(entry);
    control(".pinkie-library__close").click();
    outside.focus();
    await api.shelf();
    expect(document.activeElement).toBe(outside);
    const search = control(".pinkie-library__search");
    expect(escape(search).defaultPrevented).toBe(false);
    expect(control(".pinkie-library").hidden).toBe(false);
    search.focus();
    escape(search);
    expect(document.activeElement).not.toBe(entry);
  });

  it("never restores focus during a mode change", () => {
    const { entry, tick } = mount();
    const search = activate(entry);
    search.focus();
    const spy = vi.spyOn(entry, "focus");
    document.documentElement.dataset.laolaoMode = "metre";
    tick();
    expect(control(".pinkie-library").hidden).toBe(true);
    expect(entry.isConnected).toBe(false);
    expect(spy).not.toHaveBeenCalled();
  });

  it.each(["hidden", "inert", "disabled", "aria-hidden", "aria-disabled", "detached"])(
    "skips a %s return target",
    (state) => {
      const { entry } = mount();
      const search = activate(entry);
      search.focus();
      if (state === "detached") {
        entry.remove();
      } else {
        entry.setAttribute(state, "true");
      }
      const spy = vi.spyOn(entry, "focus");
      escape(search);
      expect(spy).not.toHaveBeenCalled();
      expect(control(".pinkie-library").hidden).toBe(true);
    },
  );
});
