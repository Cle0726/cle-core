import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createArtifactHostContext,
  createShortcutsController,
  type ArtifactRpcFn,
  type ShortcutsHandle,
} from "./artifact-dialogs.ts";

let shortcuts: ShortcutsHandle;
const request = vi.fn<ArtifactRpcFn>();
let hostWindow: Window & Record<string, unknown>;

beforeEach(() => {
  hostWindow = { navigator: { platform: "Win32", userAgent: "Windows" } } as unknown as Window &
    Record<string, unknown>;
  shortcuts = createShortcutsController(
    createArtifactHostContext({
      doc: document,
      win: hostWindow,
      request,
    }),
  );
});

afterEach(() => {
  shortcuts.dispose();
  document.body.replaceChildren();
  expect(request).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function button(parent: HTMLElement | ShadowRoot = document.body) {
  const el = document.createElement("button");
  parent.append(el);
  el.focus();
  return el;
}

async function openSheet() {
  const sheet = await shortcuts.open();
  if (!sheet) {
    throw new Error("Expected a shortcut sheet");
  }
  const box = sheet.mask.querySelector<HTMLElement>(".pinkie-shortcuts")!;
  const close = box.querySelector<HTMLButtonElement>("button")!;
  return { box, close, dismiss: sheet.close };
}

function tab(target: HTMLElement, init: KeyboardEventInit = {}) {
  const event = new KeyboardEvent("keydown", {
    key: "Tab",
    bubbles: true,
    cancelable: true,
    ...init,
  });
  target.dispatchEvent(event);
  return event;
}

describe("N4 shortcut sheet focus", () => {
  it("lands on the labelled close button and returns to the deep opener without scrolling", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    const opener = button(host.attachShadow({ mode: "open" }));
    const restore = vi.spyOn(opener, "focus");
    const { close } = await openSheet();
    expect(document.activeElement).toBe(close);
    expect(close.getAttribute("aria-label")).toBe("关闭快捷键一览");
    close.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(document.querySelector(".pinkie-shortcuts")).toBeNull();
    expect(host.shadowRoot!.activeElement).toBe(opener);
    expect(restore).toHaveBeenCalledExactlyOnceWith({ preventScroll: true });
  });

  it("remembers the search opener across asynchronous native preferences loading", async () => {
    let finishPrefs!: () => void;
    hostWindow["__pinkieNativeBridge"] = {
      loadPrefs: () =>
        new Promise<void>((resolve) => {
          finishPrefs = resolve;
        }),
    };
    const search = document.createElement("input");
    search.type = "search";
    document.body.append(search);
    search.focus();
    const opening = openSheet();
    button();
    finishPrefs();
    const { dismiss } = await opening;
    dismiss();
    expect(document.activeElement).toBe(search);
  });

  it("publishes only the latest shortcut prefs when overlapping opens settle in reverse order", async () => {
    const pending: Array<(prefs: { hotkey: string | null }) => void> = [];
    hostWindow["__pinkieNativeBridge"] = {
      loadPrefs: () =>
        new Promise<{ hotkey: string | null }>((resolve) => {
          pending.push(resolve);
        }),
    };
    const opener = button();
    const first = shortcuts.open();
    const latest = shortcuts.open();
    expect(pending).toHaveLength(2);
    const latestPrefs = { hotkey: null };
    pending[1]!(latestPrefs);
    const live = await latest;
    expect(live).not.toBeNull();
    const close = live!.mask.querySelector("button")!;
    expect(document.activeElement).toBe(close);
    pending[0]!({ hotkey: "Alt+Shift+A" });
    expect(await first).toBeNull();
    expect(hostWindow["__pinkieShortcutPrefs"]).toBe(latestPrefs);
    const rows = [...document.querySelectorAll(".pinkie-shortcuts__row")];
    const label = rows.find(
      (row) => row.querySelector("dt")?.textContent === "快速提问（在任何地方）",
    );
    expect(label?.querySelector("dd")?.textContent).toBe("已关闭");
    expect(document.querySelectorAll(".pinkie-shortcuts")).toHaveLength(1);
    expect(document.activeElement).toBe(close);
    live!.close();
    expect(document.activeElement).toBe(opener);
  });

  it("does not let a superseded read replace last-known prefs when the newest read rejects", async () => {
    const pending: Array<{ resolve: (prefs: unknown) => void; reject: (reason: unknown) => void }> =
      [];
    hostWindow["__pinkieNativeBridge"] = {
      loadPrefs: () =>
        new Promise<unknown>((resolve, reject) => {
          pending.push({ resolve, reject });
        }),
    };
    const cached = { hotkey: null };
    hostWindow["__pinkieShortcutPrefs"] = cached;
    const first = shortcuts.open();
    const latest = shortcuts.open();
    pending[0]!.resolve({ hotkey: "Alt+Shift+A" });
    expect(await first).toBeNull();
    expect(hostWindow["__pinkieShortcutPrefs"]).toBe(cached);
    pending[1]!.reject(new Error("synthetic disconnected bridge"));
    const live = await latest;
    expect(live).not.toBeNull();
    const row = [...live!.mask.querySelectorAll(".pinkie-shortcuts__row")].find(
      (item) => item.querySelector("dt")?.textContent === "快速提问（在任何地方）",
    );
    expect(row?.querySelector("dd")?.textContent).toBe("已关闭");
    expect(hostWindow["__pinkieShortcutPrefs"]).toBe(cached);
  });

  it("does not publish pending prefs or reopen the sheet after disposal", async () => {
    let resolvePrefs!: (prefs: unknown) => void;
    hostWindow["__pinkieNativeBridge"] = {
      loadPrefs: () =>
        new Promise<unknown>((resolve) => {
          resolvePrefs = resolve;
        }),
    };
    const cached = { hotkey: null };
    hostWindow["__pinkieShortcutPrefs"] = cached;
    const pending = shortcuts.open();
    shortcuts.dispose();
    resolvePrefs({ hotkey: "Alt+Shift+A" });
    expect(await pending).toBeNull();
    expect(hostWindow["__pinkieShortcutPrefs"]).toBe(cached);
    expect(document.querySelector(".pinkie-shortcuts")).toBeNull();
  });

  it("owns Escape at window capture before an underlying drawer can take focus", async () => {
    const opener = document.createElement("input");
    opener.type = "search";
    document.body.append(opener);
    opener.focus();
    const drawer = document.createElement("button");
    document.body.append(drawer);
    const escapeToDrawer = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) {
        drawer.focus();
      }
    };
    document.addEventListener("keydown", escapeToDrawer, true);
    try {
      const { close } = await openSheet();
      close.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Escape",
          bubbles: true,
          cancelable: true,
        }),
      );
      expect(document.querySelector(".pinkie-shortcuts")).toBeNull();
      expect(document.activeElement).toBe(opener);
    } finally {
      document.removeEventListener("keydown", escapeToDrawer, true);
    }
  });

  it.each([false, true])(
    "keeps Tab local, measuring vertical overflow again after resize (shift=%s)",
    async (shiftKey) => {
      const { box, close } = await openSheet();
      close.focus();
      let height = 180;
      Object.defineProperties(box, {
        clientHeight: { value: 180 },
        scrollHeight: { get: () => height },
        clientWidth: { value: 300 },
        scrollWidth: { value: 400 },
      });
      expect(tab(close, { shiftKey }).defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(close);
      expect(box.tabIndex).toBe(-1);
      height = 360;
      expect(tab(close, { shiftKey }).defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(box);
      expect(tab(box, { shiftKey }).defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(close);
      height = 180;
      expect(tab(close, { shiftKey }).defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(close);
      expect(box.tabIndex).toBe(-1);
    },
  );

  it("updates the reading stop on reflow without waiting for another key", async () => {
    let refresh: (() => void) | undefined;
    const observe = vi.fn();
    const disconnect = vi.fn();
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe = observe;
        disconnect = disconnect;
        constructor(callback: () => void) {
          refresh = callback;
        }
      },
    );
    const { box, close, dismiss } = await openSheet();
    expect(observe).toHaveBeenCalledWith(box);
    let height = 360;
    Object.defineProperties(box, {
      clientHeight: { value: 180 },
      scrollHeight: { get: () => height },
    });
    refresh?.();
    expect(box.tabIndex).toBe(0);
    height = 180;
    refresh?.();
    expect(box.tabIndex).toBe(-1);
    expect(document.activeElement).toBe(close);
    dismiss();
    expect(disconnect).toHaveBeenCalledTimes(1);
  });

  it("does not take over other controls, composition, handled keys or modified Tab", async () => {
    const { box, close } = await openSheet();
    Object.defineProperties(box, { clientHeight: { value: 100 }, scrollHeight: { value: 600 } });
    close.focus();
    for (const init of [
      { key: "ArrowDown" },
      { isComposing: true },
      { keyCode: 229 },
      { ctrlKey: true },
      { altKey: true },
      { metaKey: true },
    ]) {
      expect(tab(close, init).defaultPrevented).toBe(false);
    }
    const handled = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
    handled.preventDefault();
    close.dispatchEvent(handled);
    expect(document.activeElement).toBe(close);
    const other = button();
    expect(tab(other).defaultPrevented).toBe(false);
    shortcuts.close();
    expect(document.activeElement).toBe(other);
  });

  it("does not restore a disconnected opener on disposal", async () => {
    const opener = button();
    const restore = vi.spyOn(opener, "focus");
    const { close } = await openSheet();
    close.focus();
    opener.remove();
    shortcuts.dispose();
    expect(restore).not.toHaveBeenCalled();
    expect(document.querySelector(".pinkie-shortcuts")).toBeNull();
  });

  it("ignores stale close handles and restores the current opener only once", async () => {
    const first = button();
    const previous = await openSheet();
    previous.dismiss();
    expect(document.activeElement).toBe(first);
    const second = button();
    const restore = vi.spyOn(second, "focus");
    const current = await openSheet();
    previous.dismiss();
    expect(document.activeElement).toBe(current.close);
    current.dismiss();
    current.dismiss();
    expect(document.activeElement).toBe(second);
    expect(restore).toHaveBeenCalledTimes(1);
    expect(tab(current.close).defaultPrevented).toBe(false);
  });
});

it("does not dismiss the shortcut sheet on IME Escape or keyCode 229", async () => {
  const { close } = await openSheet();
  for (const init of [{ isComposing: true }, { keyCode: 229 }]) {
    const event = new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
      ...init,
    });
    close.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    expect(document.querySelector(".pinkie-shortcuts")).not.toBeNull();
  }
  close.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
  );
  expect(document.querySelector(".pinkie-shortcuts")).toBeNull();
});
