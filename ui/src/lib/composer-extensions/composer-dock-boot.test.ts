/* @vitest-environment jsdom */

// K6 composer-dock boot: native replacement for laolao-composer-dock.js.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  COMPOSER_DOCK_SLOT,
  installComposerDock,
  type ComposerDockBoot,
} from "./composer-dock-boot.ts";

type Slot = Window & Record<string, unknown>;
const win = window as unknown as Slot;

function visible(el: HTMLElement, rect: Partial<DOMRect> = {}): HTMLElement {
  el.getClientRects = () => [{}] as unknown as DOMRectList;
  el.getBoundingClientRect = () =>
    ({ left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0, ...rect }) as DOMRect;
  return el;
}

function composer() {
  document.body.innerHTML =
    '<div class="agent-chat__composer-shell"><div class="agent-chat__input"></div></div>';
  const shell = document.querySelector<HTMLElement>(".agent-chat__composer-shell")!;
  const input = visible(document.querySelector<HTMLElement>(".agent-chat__input")!, {
    left: 100,
    right: 700,
    top: 800,
  });
  const bar = visible(document.createElement("div"));
  bar.className = "pk-run";
  document.body.append(bar);
  return { shell, input, bar };
}

describe("installComposerDock", () => {
  let boot: ComposerDockBoot | null = null;

  beforeEach(() => {
    vi.spyOn(window, "requestAnimationFrame").mockImplementation(() => 1);
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
  });

  afterEach(() => {
    boot?.dispose();
    boot = null;
    delete win[COMPOSER_DOCK_SLOT];
    document.documentElement.removeAttribute("data-laolao-mode");
    document.body.innerHTML = "";
    vi.restoreAllMocks();
  });

  it("publishes track/schedule under the existing __pinkieComposerDock name", () => {
    boot = installComposerDock(win);
    expect(boot).not.toBeNull();
    const slot = win[COMPOSER_DOCK_SLOT] as Record<string, unknown>;
    expect(slot).toBe(boot!.bridge);
    expect(Object.keys(slot).toSorted()).toEqual(["schedule", "track"]);
    expect(Object.isFrozen(slot)).toBe(true);
  });

  it("stays inert when the legacy injection already owns the slot", () => {
    const legacy = { track: vi.fn(), schedule: vi.fn() };
    win[COMPOSER_DOCK_SLOT] = legacy;
    expect(installComposerDock(win)).toBeNull();
    expect(win[COMPOSER_DOCK_SLOT]).toBe(legacy);
  });

  it("returns null without a document", () => {
    expect(installComposerDock({} as Slot)).toBeNull();
  });

  it("ignores a late bare assignment (legacy injection loading after native)", () => {
    boot = installComposerDock(win);
    win[COMPOSER_DOCK_SLOT] = { track() {}, schedule() {} };
    expect(win[COMPOSER_DOCK_SLOT]).toBe(boot!.bridge);
  });

  it("reserves the slot and docks the run bar above the input", () => {
    const { shell, bar } = composer();
    boot = installComposerDock(win);
    boot!.bridge.track("run", bar, true);
    expect(shell.hasAttribute("data-pinkie-composer-dock")).toBe(true);
    expect(shell.style.getPropertyValue("--pinkie-composer-dock-space")).toBe("0px");
    expect(bar.style.getPropertyValue("--pinkie-composer-dock-width")).toBe("600px");
    expect(bar.style.left).toBe("100px");
    expect(bar.style.bottom).toBe(`${window.innerHeight - 800 + 6}px`);
  });

  it("clears the reserved slot in Metre and when the bar hides", () => {
    const { shell, bar } = composer();
    boot = installComposerDock(win);
    boot!.bridge.track("run", bar, true);
    expect(shell.hasAttribute("data-pinkie-composer-dock")).toBe(true);
    bar.hidden = true;
    boot!.bridge.track("run", bar, true);
    expect(shell.hasAttribute("data-pinkie-composer-dock")).toBe(false);
    expect(shell.style.getPropertyValue("--pinkie-composer-dock-space")).toBe("");

    bar.hidden = false;
    boot!.bridge.track("run", bar, true);
    expect(shell.hasAttribute("data-pinkie-composer-dock")).toBe(true);
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    bar.classList.add("is-open");
    boot!.bridge.track("run", bar, true);
    expect(shell.hasAttribute("data-pinkie-composer-dock")).toBe(false);
  });

  it("reschedules on resize, session switch and mode change until disposed", () => {
    const raf = vi.mocked(window.requestAnimationFrame);
    raf.mockImplementation(() => 0);
    boot = installComposerDock(win);
    for (const type of ["resize", "pinkie:session-selected", "laolao:modechange"]) {
      raf.mockClear();
      window.dispatchEvent(new Event(type));
      expect(raf, type).toHaveBeenCalledTimes(1);
    }
    boot!.dispose();
    expect(Object.hasOwn(win, COMPOSER_DOCK_SLOT)).toBe(false);
    raf.mockClear();
    window.dispatchEvent(new Event("resize"));
    expect(raf).not.toHaveBeenCalled();
    boot = null;
  });
});
