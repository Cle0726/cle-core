// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installModeSwitcher } from "./mode-switcher-boot.ts";

type Handle = NonNullable<ReturnType<typeof installModeSwitcher>>;

interface PinkieHost {
  modeSwitcher?: unknown;
  [key: string]: unknown;
}

type ListenerCall = readonly [type: string, listener: unknown, options?: unknown];

const MODES = ["chat", "project", "thinking", "learning", "unrestricted", "metre"] as const;
const MODE_IDS: readonly string[] = MODES;

const live = new Set<Handle>();

function host(): { Pinkie?: PinkieHost } {
  return window as unknown as { Pinkie?: PinkieHost };
}

function install(): Handle {
  const handle = installModeSwitcher({ win: window, doc: document });
  if (handle === null) {
    throw new Error("installModeSwitcher unexpectedly returned null");
  }
  live.add(handle);
  return handle;
}

function release(handle: Handle): void {
  live.delete(handle);
  handle.dispose();
}

function flush(ms = 32): Promise<void> {
  return new Promise((done) => {
    setTimeout(done, ms);
  });
}

function setUrl(search: string): void {
  history.replaceState(null, "", `/${search}`);
}

function mountChrome(): { identity: HTMLElement; crumb: HTMLElement } {
  const brand = document.createElement("div");
  brand.className = "sidebar-brand";
  const identity = document.createElement("div");
  identity.className = "sidebar-brand__identity";
  brand.append(identity);
  const crumb = document.createElement("span");
  crumb.className = "laolao-classic-breadcrumb__mode";
  document.body.append(brand, crumb);
  return { identity, crumb };
}

function switcherEl(): HTMLElement {
  const el = document.querySelector<HTMLElement>(".laolao-mode-switcher");
  if (el === null) {
    throw new Error(".laolao-mode-switcher is not mounted");
  }
  return el;
}

function clickSwitcher(): void {
  const el = switcherEl();
  const target = el.querySelector<HTMLElement>("button") ?? el;
  target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
}

function isMenuOpen(): boolean {
  const menu = document.querySelector<HTMLElement>(".laolao-mode-menu");
  return (
    menu !== null && menu.isConnected && !menu.hidden && menu.getAttribute("aria-hidden") !== "true"
  );
}

function optionModes(): string[] {
  const options = Array.from(
    document.querySelectorAll<HTMLElement>(".laolao-mode-menu .laolao-mode-menu__option"),
  );
  return options.map((option) => {
    const candidates = [...Object.values(option.dataset), option.getAttribute("value")];
    const found = candidates.find(
      (value): value is string => typeof value === "string" && MODE_IDS.includes(value),
    );
    return found ?? "";
  });
}

function isAbortedSignalOptions(options: unknown): boolean {
  if (typeof options !== "object" || options === null) {
    return false;
  }
  const signal: unknown = Reflect.get(options, "signal");
  return signal instanceof AbortSignal && signal.aborted;
}

function countCleaned(
  adds: readonly ListenerCall[],
  removes: readonly ListenerCall[],
  type: string,
): number {
  const added = adds.filter((call) => call[0] === type);
  for (const [, listener, options] of added) {
    const removed = removes.some((call) => call[0] === type && call[1] === listener);
    expect(removed || isAbortedSignalOptions(options)).toBe(true);
  }
  return added.length;
}

beforeEach(() => {
  setUrl("");
});

afterEach(() => {
  for (const handle of live) {
    handle.dispose();
  }
  live.clear();
  vi.restoreAllMocks();
  document.body.innerHTML = "";
  localStorage.clear();
  sessionStorage.clear();
  delete document.documentElement.dataset.laolaoMode;
  Reflect.deleteProperty(window, "Pinkie");
  history.replaceState(null, "", "/");
});

describe("installModeSwitcher — coexistence", () => {
  it("returns null and preserves a pre-existing window.Pinkie.modeSwitcher and sibling keys", () => {
    const existing = Object.freeze({ owner: "someone-else" });
    const sibling = { marker: true };
    host().Pinkie = { modeSwitcher: existing, sibling };
    mountChrome();

    const result = installModeSwitcher({ win: window, doc: document });

    expect(result).toBeNull();
    expect(host().Pinkie?.modeSwitcher).toBe(existing);
    expect(host().Pinkie?.sibling).toBe(sibling);
    expect(document.querySelector(".laolao-mode-switcher")).toBeNull();
  });

  it("second install while active returns null without throwing or mutating the published api", () => {
    const first = install();
    const published = host().Pinkie?.modeSwitcher;
    expect(published).toBe(first.publicApi);

    let second: ReturnType<typeof installModeSwitcher> = null;
    expect(() => {
      second = installModeSwitcher({ win: window, doc: document });
    }).not.toThrow();

    expect(second).toBeNull();
    expect(host().Pinkie?.modeSwitcher).toBe(published);
  });
});

describe("installModeSwitcher — publication lifecycle", () => {
  it("publishes a frozen api on window.Pinkie.modeSwitcher", () => {
    const handle = install();
    const api = handle.publicApi;

    expect(host().Pinkie?.modeSwitcher).toBe(api);
    expect(Object.isFrozen(api)).toBe(true);
    expect(typeof api.activeMode).toBe("function");
    expect(typeof api.switchMode).toBe("function");
    expect(typeof api.render).toBe("function");
    expect(typeof api.closeMenu).toBe("function");
    expect(typeof handle.dispose).toBe("function");
  });

  it("removes window.Pinkie.modeSwitcher on dispose()", () => {
    const handle = install();
    release(handle);

    expect(host().Pinkie?.modeSwitcher).toBeUndefined();
  });

  it("does not delete window.Pinkie.modeSwitcher on dispose() when replaced by someone else", () => {
    const handle = install();
    const pinkie = host().Pinkie;
    if (pinkie === undefined) {
      throw new Error("window.Pinkie was not created");
    }
    const replacement = Object.freeze({ owner: "replacement" });
    pinkie.modeSwitcher = replacement;

    release(handle);

    expect(host().Pinkie?.modeSwitcher).toBe(replacement);
  });

  it("can be reinstalled after dispose()", () => {
    const first = install();
    const firstApi = first.publicApi;
    release(first);

    const second = install();

    expect(second.publicApi).not.toBe(firstApi);
    expect(host().Pinkie?.modeSwitcher).toBe(second.publicApi);
  });
});

describe("installModeSwitcher — activeMode()", () => {
  it("defaults to chat", () => {
    const { publicApi } = install();
    expect(publicApi.activeMode()).toBe("chat");
  });

  it("resolves project from ?session=agent:project:demo", () => {
    setUrl("?session=agent:project:demo");
    const { publicApi } = install();
    expect(publicApi.activeMode()).toBe("project");
  });

  it("resolves metre from ?session=agent:roles:pinkie-child:c1", () => {
    setUrl("?session=agent:roles:pinkie-child:c1");
    const { publicApi } = install();
    expect(publicApi.activeMode()).toBe("metre");
  });

  it("falls back to localStorage laolao:active-mode", () => {
    localStorage.setItem("laolao:active-mode", "thinking");
    const { publicApi } = install();
    expect(publicApi.activeMode()).toBe("thinking");
  });

  it("prefers the session URL over localStorage", () => {
    localStorage.setItem("laolao:active-mode", "learning");
    setUrl("?session=agent:project:demo");
    const { publicApi } = install();
    expect(publicApi.activeMode()).toBe("project");
  });
});

describe("installModeSwitcher — render()", () => {
  it("sets data-laolao-mode and dispatches laolao:modechange", () => {
    setUrl("?session=agent:project:demo");
    mountChrome();
    const seen = new Set<Event>();
    const onChange = (event: Event): void => {
      seen.add(event);
    };
    window.addEventListener("laolao:modechange", onChange);
    document.addEventListener("laolao:modechange", onChange);

    try {
      const { publicApi } = install();
      publicApi.render();

      expect(document.documentElement.dataset.laolaoMode).toBe("project");
      expect(seen.size).toBeGreaterThanOrEqual(1);
      for (const event of seen) {
        if (event instanceof CustomEvent && typeof event.detail === "object" && event.detail) {
          const mode: unknown = Reflect.get(event.detail, "mode");
          if (mode !== undefined) {
            expect(mode).toBe("project");
          }
        }
      }
    } finally {
      window.removeEventListener("laolao:modechange", onChange);
      document.removeEventListener("laolao:modechange", onChange);
    }
  });

  it("mounts .laolao-mode-switcher inside .sidebar-brand__identity idempotently", () => {
    const { identity } = mountChrome();
    const { publicApi } = install();

    publicApi.render();
    publicApi.render();
    publicApi.render();

    const switchers = document.querySelectorAll(".laolao-mode-switcher");
    expect(switchers).toHaveLength(1);
    expect(identity.contains(switchers[0] ?? null)).toBe(true);
  });

  it("updates .laolao-classic-breadcrumb__mode text per mode", () => {
    const { crumb } = mountChrome();
    const { publicApi } = install();

    publicApi.render();
    const chatLabel = crumb.textContent?.trim() ?? "";
    expect(chatLabel).not.toBe("");

    setUrl("?session=agent:project:demo");
    publicApi.render();
    const projectLabel = crumb.textContent?.trim() ?? "";
    expect(projectLabel).not.toBe("");
    expect(projectLabel).not.toBe(chatLabel);
    expect(document.documentElement.dataset.laolaoMode).toBe("project");
  });
});

describe("installModeSwitcher — covered destination reveal", () => {
  it.each([
    ["chat", "metre", "main", "metre"],
    ["metre", "learning", "metre", "learning"],
  ] as const)(
    "paints %s → %s while the cover is still connected, without carrying the old portrait",
    async (source, target, sourceAgent, targetAgent) => {
      setUrl(`?session=agent:${sourceAgent}:main`);
      const { crumb } = mountChrome();
      const overlay = document.createElement("section");
      overlay.className = "laolao-mode-transition";
      const coverage = Promise.withResolvers<void>();
      const reveal = Promise.withResolvers<void>();
      const finish = vi.fn(async () => {
        await reveal.promise;
        overlay.remove();
      });
      const play = vi.fn(() => {
        document.body.append(overlay);
        return {
          overlay,
          ready: Promise.resolve(),
          covered: coverage.promise,
          finish,
          waiting: vi.fn(),
          abort: () => overlay.remove(),
        };
      });
      vi.stubGlobal("PinkieMetreTransition", { play, leave: () => null });
      vi.stubGlobal("PinkieModeTransitionFx", { play });
      const handle = install();
      handle.publicApi.render();
      const modeChanges: string[] = [];
      const onModeChange = (event: Event) =>
        modeChanges.push((event as CustomEvent<{ mode: string }>).detail.mode);
      window.addEventListener("laolao:modechange", onModeChange);
      const switching = handle.publicApi.switchMode(target);
      try {
        await vi.waitFor(() => expect(play).toHaveBeenCalledOnce());
        expect(overlay.isConnected).toBe(true);
        expect(document.documentElement.dataset.laolaoMode).toBe(source);
        expect(switcherEl().dataset.mode).toBe(source);
        expect(modeChanges).toEqual([]);

        coverage.resolve();
        await vi.waitFor(() => expect(finish).toHaveBeenCalledOnce(), { timeout: 2000 });

        // finish() is still waiting: the destination must be painted behind the
        // fully opaque cover, not only after the transition promise settles.
        expect(overlay.isConnected).toBe(true);
        expect(new URL(location.href).searchParams.get("session")).toBe(
          `agent:${targetAgent}:main`,
        );
        expect(document.documentElement.dataset.laolaoMode).toBe(target);
        expect(document.documentElement.hasAttribute("data-laolao-mode-pending")).toBe(false);
        expect(switcherEl().dataset.mode).toBe(target);
        expect(crumb.textContent).toContain(target === "metre" ? "Metre" : "学习模式");
        expect(switcherEl().querySelector(".laolao-mode-button__portrait-leaving")).toBeNull();
        expect(modeChanges).toEqual([target]);

        reveal.resolve();
        await switching;
        expect(overlay.isConnected).toBe(false);
        expect(modeChanges).toEqual([target]);
      } finally {
        window.removeEventListener("laolao:modechange", onModeChange);
        coverage.resolve();
        reveal.resolve();
        release(handle);
        await switching;
        vi.unstubAllGlobals();
      }
    },
  );

  it("keeps ordinary Pinkie portrait swaps deferred until the cover finishes", async () => {
    setUrl("?session=agent:main:main");
    mountChrome();
    const overlay = document.createElement("section");
    const reveal = Promise.withResolvers<void>();
    const finish = vi.fn(async () => {
      await reveal.promise;
      overlay.remove();
    });
    vi.stubGlobal("PinkieModeTransitionFx", {
      play: () => {
        document.body.append(overlay);
        return { overlay, ready: Promise.resolve(), covered: Promise.resolve(), finish };
      },
    });
    const handle = install();
    handle.publicApi.render();
    const switching = handle.publicApi.switchMode("project");
    try {
      await vi.waitFor(() => expect(finish).toHaveBeenCalledOnce(), { timeout: 2000 });
      expect(overlay.isConnected).toBe(true);
      expect(document.documentElement.dataset.laolaoMode).toBe("project");
      expect(switcherEl().dataset.mode).toBe("chat");
      reveal.resolve();
      await switching;
      expect(switcherEl().dataset.mode).toBe("project");
      expect(switcherEl().querySelector(".laolao-mode-button__portrait-leaving")).not.toBeNull();
    } finally {
      reveal.resolve();
      release(handle);
      await switching;
      vi.unstubAllGlobals();
    }
  });
});

describe("installModeSwitcher — menu", () => {
  function focusMenuItem(trigger = switcherEl()): HTMLButtonElement {
    trigger.focus();
    trigger.click();
    const item = document.querySelector<HTMLButtonElement>(".laolao-mode-menu__option")!;
    item.focus();
    return item;
  }

  function escapeFrom(target: HTMLElement): void {
    target.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  }

  function menuOptions(): HTMLButtonElement[] {
    return Array.from(
      document.querySelectorAll<HTMLButtonElement>('.laolao-mode-menu [role="menuitemradio"]'),
    );
  }
  function pressMenuKey(
    target: HTMLElement,
    key: string,
    init: KeyboardEventInit = {},
  ): KeyboardEvent {
    const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
    target.dispatchEvent(event);
    return event;
  }
  it("focuses the selected radio for a keyboard activation, not a pointer click", () => {
    setUrl("?session=agent:project:demo");
    mountChrome();
    const { publicApi } = install();
    const trigger = switcherEl();
    trigger.focus();
    trigger.dispatchEvent(new MouseEvent("click", { detail: 1, bubbles: true, cancelable: true }));
    expect(document.activeElement).toBe(trigger);
    publicApi.closeMenu();
    trigger.click();
    expect(document.activeElement).toBe(
      menuOptions().find((item) => item.dataset.mode === "project"),
    );
  });
  it("handles Home/End and wrapping arrows before document capture without selecting a mode", () => {
    mountChrome();
    const { publicApi } = install();
    const trigger = switcherEl();
    trigger.click();
    const options = menuOptions();
    const capture = vi.fn();
    document.addEventListener("keydown", capture, true);
    try {
      expect(pressMenuKey(options[0]!, "End").defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(options.at(-1));
      pressMenuKey(options.at(-1)!, "ArrowDown");
      expect(document.activeElement).toBe(options[0]);
      pressMenuKey(options[0]!, "ArrowUp");
      expect(document.activeElement).toBe(options.at(-1));
      pressMenuKey(options.at(-1)!, "Home");
      expect(document.activeElement).toBe(options[0]);
      expect(pressMenuKey(options[0]!, "Escape").defaultPrevented).toBe(true);
      expect(isMenuOpen()).toBe(false);
      expect(document.activeElement).toBe(trigger);
      expect(publicApi.activeMode()).toBe("chat");
      expect(capture).not.toHaveBeenCalled();
    } finally {
      document.removeEventListener("keydown", capture, true);
    }
  });
  it.each([false, true])(
    "Classic %s Shift+Tab returns to trigger without eating Tab",
    (shiftKey) => {
      mountChrome();
      install();
      const trigger = switcherEl();
      const option = focusMenuItem(trigger);
      expect(pressMenuKey(option, "Tab", { shiftKey }).defaultPrevented).toBe(false);
      expect(isMenuOpen()).toBe(false);
      expect(document.activeElement).toBe(trigger);
    },
  );
  it("keeps Metre Tab native and does not close the menu", () => {
    setUrl("?session=agent:roles:pinkie-child:c1");
    mountChrome();
    install();
    const option = focusMenuItem();
    expect(pressMenuKey(option, "Tab").defaultPrevented).toBe(false);
    expect(isMenuOpen()).toBe(true);
  });
  it.each([
    { isComposing: true },
    { keyCode: 229 },
    { altKey: true },
    { ctrlKey: true },
    { metaKey: true },
    { shiftKey: true },
  ] satisfies KeyboardEventInit[])("ignores modified or IME menu keys: %j", (init) => {
    mountChrome();
    install();
    const option = focusMenuItem();
    for (const key of ["ArrowUp", "Escape"]) {
      expect(pressMenuKey(option, key, init).defaultPrevented).toBe(false);
      expect(isMenuOpen()).toBe(true);
      expect(document.activeElement).toBe(option);
    }
  });
  it("ignores already consumed menu keys and releases capture on disposal", () => {
    mountChrome();
    const handle = install();
    const trigger = switcherEl();
    const option = focusMenuItem(trigger);
    const event = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    event.preventDefault();
    option.dispatchEvent(event);
    expect(isMenuOpen()).toBe(true);
    const remove = vi.spyOn(window, "removeEventListener");
    release(handle);
    expect(remove).toHaveBeenCalledWith("keydown", expect.any(Function), true);
    expect(isMenuOpen()).toBe(false);
  });

  it.each([".laolao-mode-switcher", ".laolao-mode-dock-trigger"])(
    "returns focus to %s when Escape dismisses its focused menu",
    (selector) => {
      const postMessage = vi.fn();
      vi.stubGlobal("webkit", { messageHandlers: { laolaoWorkspaceDock: { postMessage } } });
      try {
        mountChrome();
        install();
        const trigger = document.querySelector<HTMLButtonElement>(selector)!;
        const item = focusMenuItem(trigger);

        escapeFrom(item);

        expect(isMenuOpen()).toBe(false);
        expect(trigger.getAttribute("aria-expanded")).toBe("false");
        expect(document.activeElement).toBe(trigger);
        expect(postMessage).not.toHaveBeenCalled();
      } finally {
        vi.unstubAllGlobals();
      }
    },
  );

  it("leaves focus outside the menu alone on Escape", () => {
    mountChrome();
    install();
    focusMenuItem();
    const outside = document.createElement("button");
    document.body.append(outside);
    outside.focus();

    escapeFrom(outside);

    expect(isMenuOpen()).toBe(false);
    expect(document.activeElement).toBe(outside);
  });

  it("does not override focus taken by a dialog as the menu closes", () => {
    mountChrome();
    install();
    const item = focusMenuItem();
    const menu = item.closest<HTMLElement>(".laolao-mode-menu")!;
    const dialog = document.createElement("dialog");
    const field = document.createElement("input");
    dialog.append(field);
    document.body.append(dialog);
    const remove = menu.remove.bind(menu);
    vi.spyOn(menu, "remove").mockImplementation(() => {
      remove();
      dialog.open = true;
      field.focus();
    });

    escapeFrom(item);

    expect(document.activeElement).toBe(field);
  });

  it("does not refocus the trigger on programmatic close", () => {
    mountChrome();
    const { publicApi } = install();
    focusMenuItem();
    publicApi.closeMenu();
    expect(document.activeElement).not.toBe(switcherEl());
  });

  it("opens .laolao-mode-menu with all six options on click", async () => {
    mountChrome();
    const { publicApi } = install();
    publicApi.render();

    clickSwitcher();
    await flush();

    expect(isMenuOpen()).toBe(true);
    const modes = optionModes();
    expect(modes).toHaveLength(6);
    expect([...modes].toSorted()).toEqual([...MODE_IDS].toSorted());
  });

  it("closeMenu() closes the menu", async () => {
    mountChrome();
    const { publicApi } = install();
    publicApi.render();

    clickSwitcher();
    await flush();
    expect(isMenuOpen()).toBe(true);

    publicApi.closeMenu();
    await flush();
    expect(isMenuOpen()).toBe(false);
  });

  it("Escape closes the menu", async () => {
    mountChrome();
    const { publicApi } = install();
    publicApi.render();

    clickSwitcher();
    await flush();
    expect(isMenuOpen()).toBe(true);

    document.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
    );
    await flush();
    expect(isMenuOpen()).toBe(false);
  });
});

describe("installModeSwitcher — mode art", () => {
  afterEach(() => {
    delete document.documentElement.dataset.pinkiePlatform;
    Reflect.deleteProperty(window, "PinkieMotion");
    Reflect.deleteProperty(window, "PinkieModeTransitionFx");
  });

  it.each([
    { platform: "windows", upfront: 0 },
    { platform: "macos", upfront: 5 },
  ])("on $platform loads $upfront modes ahead of any choice", async ({ platform, upfront }) => {
    const preload = vi.fn(() => Promise.resolve());
    const modeAssets = vi.fn(() => Promise.resolve([]));
    const warm = vi.fn();
    Object.assign(window, {
      PinkieMotion: { preload, modeAssets },
      PinkieModeTransitionFx: { warm },
    });
    document.documentElement.dataset.pinkiePlatform = platform;
    mountChrome();
    const { publicApi } = install();
    publicApi.render();
    window.dispatchEvent(new Event("load"));
    await flush(200);
    expect(warm).toHaveBeenCalledTimes(upfront);
    expect(preload).toHaveBeenCalledTimes(upfront);
    expect(modeAssets).toHaveBeenCalledTimes(upfront);

    // Pointing at a mode still gets that one ready before the click.
    clickSwitcher();
    await flush();
    warm.mockClear();
    const option = [
      ...document.querySelectorAll<HTMLElement>(".laolao-mode-menu__option"),
    ].find((_, index) => optionModes()[index] === "thinking");
    option?.dispatchEvent(new Event("pointerenter"));
    expect(warm).toHaveBeenCalledWith("thinking", { soon: true });
  });
});

describe("installModeSwitcher — dispose()", () => {
  it("removes popstate and pinkie:open-session-in-mode listeners cleanly", () => {
    const winAdd = vi.spyOn(window, "addEventListener");
    const winRemove = vi.spyOn(window, "removeEventListener");
    const docAdd = vi.spyOn(document, "addEventListener");
    const docRemove = vi.spyOn(document, "removeEventListener");

    mountChrome();
    const handle = install();
    handle.publicApi.render();
    release(handle);

    const winAdds: readonly ListenerCall[] = winAdd.mock.calls;
    const winRemoves: readonly ListenerCall[] = winRemove.mock.calls;
    const docAdds: readonly ListenerCall[] = docAdd.mock.calls;
    const docRemoves: readonly ListenerCall[] = docRemove.mock.calls;

    for (const type of ["popstate", "pinkie:open-session-in-mode"]) {
      const total =
        countCleaned(winAdds, winRemoves, type) + countCleaned(docAdds, docRemoves, type);
      expect(total).toBeGreaterThanOrEqual(1);
    }
  });

  it("ignores popstate after dispose()", async () => {
    mountChrome();
    const handle = install();
    handle.publicApi.render();
    expect(document.documentElement.dataset.laolaoMode).toBe("chat");

    release(handle);
    setUrl("?session=agent:project:demo");
    window.dispatchEvent(new PopStateEvent("popstate"));
    await flush();

    expect(document.documentElement.dataset.laolaoMode).not.toBe("project");
  });

  it("disconnects the Pinkie.domWatch observer so later DOM changes do not remount", async () => {
    mountChrome();
    const handle = install();
    handle.publicApi.render();
    release(handle);

    document.body.innerHTML = "";
    const { identity } = mountChrome();
    identity.append(document.createElement("span"));
    await flush();

    expect(document.querySelector(".laolao-mode-switcher")).toBeNull();
    expect(host().Pinkie?.modeSwitcher).toBeUndefined();
  });
});

describe("mode-switch static invariants", () => {
  const files = [
    "mode-switcher-boot.ts",
    "mode-switcher-menu.ts",
    "mode-switcher-transition.ts",
    "mode-switcher-dock.ts",
    "mode-switcher-catalog.ts",
  ] as const;
  const here = dirname(fileURLToPath(import.meta.url));

  it.each(files)("%s creates zero MutationObserver instances", (file) => {
    const source = readFileSync(resolve(here, file), "utf8");
    expect(source.length).toBeGreaterThan(0);
    expect(source.match(/\bnew\s+MutationObserver\b/g) ?? []).toHaveLength(0);
  });
});

describe("installModeSwitcher — legacy laolao-mode-switcher.js", () => {
  function appendLegacyScript(src = "/laolao-mode-switcher.js?v=1"): void {
    const script = document.createElement("script");
    script.src = src;
    document.head.append(script);
  }

  function setReadyState(state: DocumentReadyState): void {
    Object.defineProperty(document, "readyState", { configurable: true, get: () => state });
  }

  afterEach(() => {
    Reflect.deleteProperty(document, "readyState");
    document.head.querySelectorAll("script").forEach((script) => script.remove());
  });

  it.each(["complete", "interactive"] as const)(
    "returns null when the %s page already carries the legacy script",
    async (state) => {
      setReadyState(state);
      mountChrome();
      appendLegacyScript();

      expect(installModeSwitcher({ win: window, doc: document })).toBeNull();
      await flush();

      expect(host().Pinkie?.modeSwitcher).toBeUndefined();
      expect(document.querySelector(".laolao-mode-switcher")).toBeNull();
    },
  );

  it("mounts when the legacy placeholder is disabled", () => {
    setReadyState("complete");
    mountChrome();
    appendLegacyScript();
    document.head.querySelector("script")!.type = "application/x-pinkie-legacy";

    install();
    expect(document.querySelectorAll(".laolao-mode-switcher")).toHaveLength(1);
  });

  it("does not resume mode switching after a pending unlock is disposed", async () => {
    setReadyState("complete");
    mountChrome();
    const unlock = Promise.withResolvers<boolean>();
    const lock = { ensureUnlocked: () => unlock.promise };
    Object.defineProperty(window, "__pinkieMetreLock", { value: lock, configurable: true });
    const started = vi.fn();
    window.addEventListener("laolao:mode-transition-start", started);
    try {
      const handle = install();
      const switching = handle.publicApi.switchMode("metre");
      release(handle);
      unlock.resolve(true);
      await flush();
      expect(started).not.toHaveBeenCalled();
      await switching;
      expect(document.documentElement.hasAttribute("data-laolao-mode-pending")).toBe(false);
    } finally {
      Reflect.deleteProperty(window, "__pinkieMetreLock");
      window.removeEventListener("laolao:mode-transition-start", started);
    }
  });

  it("yields at DOMContentLoaded when the legacy script tag was parsed", async () => {
    setReadyState("loading");
    mountChrome();
    install();
    expect(host().Pinkie?.modeSwitcher).toBeDefined();

    appendLegacyScript();
    setReadyState("interactive");
    document.dispatchEvent(new Event("DOMContentLoaded"));
    await flush();

    expect(host().Pinkie?.modeSwitcher).toBeUndefined();
    expect(document.querySelector(".laolao-mode-switcher")).toBeNull();
    expect(document.querySelectorAll(".laolao-mode-menu")).toHaveLength(0);
  });

  it("renders at DOMContentLoaded without the legacy script and opens exactly one menu", async () => {
    setReadyState("loading");
    mountChrome();
    install();

    setReadyState("interactive");
    document.dispatchEvent(new Event("DOMContentLoaded"));
    await flush();
    clickSwitcher();
    await flush();

    expect(isMenuOpen()).toBe(true);
    expect(document.querySelectorAll(".laolao-mode-menu")).toHaveLength(1);
  });
});
