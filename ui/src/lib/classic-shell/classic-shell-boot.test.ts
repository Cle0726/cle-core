import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DOM_WATCH_API } from "../dom-watch/dom-watch-boot.ts";
import { hasLegacyClassicShellScript, installClassicShell } from "./classic-shell-boot.ts";

type InstallResult = NonNullable<ReturnType<typeof installClassicShell>>;

type PinkieGlobal = {
  classicShell?: unknown;
  domWatch?: unknown;
  [key: string]: unknown;
};

const FALLBACK_RAIL_SELECTOR = '.chat-workspace-rail[data-laolao-fallback-rail="1"]';
const LEGACY_SCRIPT_SELECTOR = 'script[src*="laolao-classic-shell.js"]';
const MODE_CHANGE_EVENT = "laolao:modechange";

const handles: InstallResult[] = [];

function pinkieOf(win: Window): PinkieGlobal | undefined {
  const value: unknown = Reflect.get(win, "Pinkie");
  if (value === undefined || value === null || typeof value !== "object") {
    return undefined;
  }
  return value as PinkieGlobal;
}

function setPinkie(win: Window, value: PinkieGlobal): void {
  Reflect.set(win, "Pinkie", value);
}

function install(): InstallResult {
  const handle = installClassicShell({ win: window, doc: document });
  if (handle === null) {
    throw new Error("installClassicShell unexpectedly returned null");
  }
  handles.push(handle);
  return handle;
}

function disposeTracked(handle: InstallResult): void {
  const index = handles.indexOf(handle);
  if (index >= 0) {
    handles.splice(index, 1);
  }
  handle.dispose();
}

function setUrl(pathAndQuery: string): void {
  window.history.replaceState(null, "", pathAndQuery);
}

// The unit project runs with `isolate: false`, so a leftover legacy <script> tag would make
// every later install in the shared jsdom document yield; always strip it.
function removeLegacyScripts(): void {
  document.querySelectorAll(LEGACY_SCRIPT_SELECTOR).forEach((node) => node.remove());
}

function addLegacyScript(): void {
  const script = document.createElement("script");
  script.src = "/laolao-classic-shell.js?v=1";
  document.head.append(script);
}

const FOOTER_MARKUP =
  '<div class="sidebar-shell__footer"><div class="sidebar-footer-actions"></div></div>';

function resetEnvironment(): void {
  removeLegacyScripts();
  document.body.innerHTML = "";
  delete document.documentElement.dataset.laolaoClassicShell;
  delete document.documentElement.dataset.laolaoMode;
  Reflect.deleteProperty(window, "Pinkie");
  setUrl("/");
}

beforeEach(() => {
  resetEnvironment();
});

afterEach(() => {
  while (handles.length > 0) {
    const handle = handles.pop();
    handle?.dispose();
  }
  vi.restoreAllMocks();
  resetEnvironment();
});

describe("installClassicShell", () => {
  describe("coexistence guard", () => {
    it("returns null and preserves a pre-existing window.Pinkie.classicShell", () => {
      const existing = { render: vi.fn(), activeMode: vi.fn(), closeFooterMenu: vi.fn() };
      setPinkie(window, { classicShell: existing });

      const result = installClassicShell({ win: window, doc: document });

      expect(result).toBeNull();
      expect(pinkieOf(window)?.classicShell).toBe(existing);
      expect(Object.isFrozen(existing)).toBe(false);
      expect(existing.render).not.toHaveBeenCalled();
    });

    it("keeps other Pinkie namespaces intact when installing", () => {
      const marker = { keep: true };
      setPinkie(window, { other: marker });

      install();

      expect(pinkieOf(window)?.["other"]).toBe(marker);
    });

    it("returns null on a second install while the first is still active", () => {
      const first = install();

      const second = installClassicShell({ win: window, doc: document });

      expect(second).toBeNull();
      expect(pinkieOf(window)?.classicShell).toBe(first.publicApi);
    });

    it("yields to a legacy laolao-classic-shell.js script tag without installing anything", () => {
      document.body.innerHTML = FOOTER_MARKUP;
      const createObserver = vi.fn(() => ({ observe: vi.fn(), disconnect: vi.fn() }));
      setPinkie(window, { domWatch: { createObserver } });
      const winAdd = vi.spyOn(window, "addEventListener");
      const docAdd = vi.spyOn(document, "addEventListener");
      try {
        addLegacyScript();
        expect(hasLegacyClassicShellScript(document)).toBe(true);

        const result = installClassicShell({ win: window, doc: document });

        expect(result).toBeNull();
        const pinkie = pinkieOf(window);
        expect(pinkie !== undefined && "classicShell" in pinkie).toBe(false);
        expect(document.documentElement.dataset.laolaoClassicShell).toBeUndefined();
        expect(document.querySelector(".sidebar-footer-actions")?.childElementCount).toBe(0);
        expect(document.querySelector(".laolao-footer-more")).toBeNull();
        expect(document.querySelector(".laolao-footer-overflow")).toBeNull();
        expect(createObserver).not.toHaveBeenCalled();
        expect(winAdd).not.toHaveBeenCalled();
        expect(docAdd).not.toHaveBeenCalled();
      } finally {
        removeLegacyScripts();
      }
      expect(hasLegacyClassicShellScript(document)).toBe(false);
    });

    it("tears down before touching the footer when the legacy script appears after install", () => {
      document.body.innerHTML = FOOTER_MARKUP;
      const disconnect = vi.fn();
      const createObserver = vi.fn(() => ({ observe: vi.fn(), disconnect }));
      setPinkie(window, { domWatch: { createObserver } });
      const handle = install();
      const winRemove = vi.spyOn(window, "removeEventListener");
      try {
        addLegacyScript();

        handle.publicApi.render();

        expect(document.querySelector(".laolao-footer-more")).toBeNull();
        expect(document.querySelector(".laolao-footer-overflow")).toBeNull();
        expect(document.querySelector(".sidebar-footer-actions")?.childElementCount).toBe(0);
        expect(pinkieOf(window)?.classicShell).toBeUndefined();
        expect(disconnect).toHaveBeenCalled();
        expect(winRemove.mock.calls.some(([type]) => type === MODE_CHANGE_EVENT)).toBe(true);

        // Later renders stay inert even once the tag is gone again.
        removeLegacyScripts();
        handle.publicApi.render();
        expect(document.querySelector(".laolao-footer-more")).toBeNull();
      } finally {
        removeLegacyScripts();
      }
    });
  });

  describe("install and dispose lifecycle", () => {
    it("marks the document, exposes a frozen public API and cleans up on dispose", () => {
      document.body.innerHTML = '<div class="shell shell--chat"></div>';
      const handle = install();
      handle.publicApi.render();

      expect(document.documentElement.dataset.laolaoClassicShell).toBe("1");
      expect(pinkieOf(window)?.classicShell).toBe(handle.publicApi);
      expect(Object.isFrozen(handle.publicApi)).toBe(true);
      expect(typeof handle.publicApi.render).toBe("function");
      expect(typeof handle.publicApi.activeMode).toBe("function");
      expect(typeof handle.publicApi.closeFooterMenu).toBe("function");

      disposeTracked(handle);

      expect(document.documentElement.dataset.laolaoClassicShell).toBeUndefined();
      expect(pinkieOf(window)?.classicShell).toBeUndefined();
    });

    it("rejects mutation of the frozen public API", () => {
      const handle = install();
      const originalRender = handle.publicApi.render;

      const assigned = Reflect.set(handle.publicApi, "render", () => undefined);

      expect(assigned).toBe(false);
      expect(handle.publicApi.render).toBe(originalRender);
    });

    it("defaults to the global window and document when no options are given", () => {
      document.body.innerHTML = '<div class="shell"></div>';
      const handle = installClassicShell({});
      expect(handle).not.toBeNull();
      if (handle === null) {
        return;
      }
      handles.push(handle);
      handle.publicApi.render();

      expect(pinkieOf(window)?.classicShell).toBe(handle.publicApi);
      expect(document.documentElement.dataset.laolaoClassicShell).toBe("1");
    });

    it("can be installed again after dispose", () => {
      document.body.innerHTML = '<div class="shell shell--chat"></div>';
      const first = install();
      disposeTracked(first);

      const second = install();
      second.publicApi.render();

      expect(second.publicApi).not.toBe(first.publicApi);
      expect(pinkieOf(window)?.classicShell).toBe(second.publicApi);
      expect(document.documentElement.dataset.laolaoClassicShell).toBe("1");
    });
  });

  describe("activeMode()", () => {
    it("falls back to chat when no mode hint exists", () => {
      const handle = install();

      expect(handle.publicApi.activeMode()).toBe("chat");
    });

    it("reads the mode from data-laolao-mode", () => {
      document.documentElement.dataset.laolaoMode = "project";
      const handle = install();

      expect(handle.publicApi.activeMode()).toBe("project");
    });

    it("reads project mode from an agent:project session key in the URL", () => {
      setUrl("/?session=agent:project:demo-workspace");
      const handle = install();

      expect(handle.publicApi.activeMode()).toBe("project");
    });

    it("stays in chat mode for non-project session keys", () => {
      setUrl("/?session=agent:main:main");
      const handle = install();

      expect(handle.publicApi.activeMode()).toBe("chat");
    });

    it("re-resolves the mode on every call", () => {
      const handle = install();
      expect(handle.publicApi.activeMode()).toBe("chat");

      document.documentElement.dataset.laolaoMode = "project";

      expect(handle.publicApi.activeMode()).toBe("project");
    });
  });

  describe("render() shell ownership", () => {
    const fixture =
      '<aside class="sidebar"><nav class="sidebar-nav"><a class="nav-item--home"><span class="nav-item__text">Home</span></a></nav></aside>' +
      FOOTER_MARKUP +
      '<div class="topbar-breadcrumbs">Original breadcrumb</div>' +
      '<div class="agent-chat__input"><textarea placeholder="Original composer"></textarea></div>' +
      '<div class="chat-workbench"></div>';

    it.each(["", "shell shell--booting", "shell shell--onboarding"])(
      "leaves absent, booting, and onboarding shells untouched (%s)",
      (shellClass) => {
        document.body.innerHTML = shellClass
          ? `<main class="${shellClass}">${fixture}</main>`
          : fixture;
        const original = document.body.innerHTML;
        const handle = install();
        expect(document.documentElement.dataset.laolaoClassicShell).toBeUndefined();

        handle.publicApi.render();

        expect(document.documentElement.dataset.laolaoClassicShell).toBeUndefined();
        expect(document.body.innerHTML).toBe(original);
      },
    );

    it("activates after a formal shell is inserted, without touching the boot screen first", async () => {
      vi.useFakeTimers();
      try {
        setPinkie(window, { domWatch: DOM_WATCH_API });
        document.body.innerHTML = '<main class="shell shell--booting">Booting...</main>';
        install();
        await Promise.resolve();
        vi.advanceTimersToNextFrame();
        expect(document.documentElement.dataset.laolaoClassicShell).toBeUndefined();

        const page = document.createElement("main");
        page.className = "shell";
        document.body.replaceChildren(page);
        await Promise.resolve();
        vi.advanceTimersToNextFrame();
        expect(document.documentElement.dataset.laolaoClassicShell).toBe("1");
      } finally {
        vi.useRealTimers();
      }
    });

    it("does not clear a preexisting shell marker if no formal shell ever mounted", () => {
      document.documentElement.dataset.laolaoClassicShell = "1";
      const handle = install();
      handle.publicApi.render();

      disposeTracked(handle);

      expect(document.documentElement.dataset.laolaoClassicShell).toBe("1");
    });

    it("updates shared navigation and footer only on a formal non-chat page", () => {
      document.body.innerHTML = `<main class="shell">${fixture}</main>`;
      const handle = install();

      handle.publicApi.render();

      expect(document.documentElement.dataset.laolaoClassicShell).toBe("1");
      expect(document.querySelector(".nav-item__text")?.textContent).toBe("概览");
      expect(document.querySelector(".laolao-footer-more")).not.toBeNull();
      expect(document.querySelector(".topbar-breadcrumbs")?.textContent).toBe(
        "Original breadcrumb",
      );
      expect(document.querySelector("textarea")?.getAttribute("placeholder")).toBe(
        "Original composer",
      );
      expect(document.querySelector(FALLBACK_RAIL_SELECTOR)).toBeNull();

      // A later chat mount can take ownership of these chat-only controls.
      document.querySelector(".shell")?.classList.add("shell--chat");
      handle.publicApi.render();
      expect(document.querySelector(".topbar-breadcrumbs")?.textContent).toContain("唠嗑模式");
      expect(document.querySelector("textarea")?.getAttribute("placeholder")).not.toBe(
        "Original composer",
      );
      expect(document.querySelectorAll(FALLBACK_RAIL_SELECTOR)).toHaveLength(1);
    });
  });

  describe("render() breadcrumbs", () => {
    it("writes the chat mode label into the topbar breadcrumbs", () => {
      document.body.innerHTML =
        '<div class="shell shell--chat"><div class="topbar"><div class="topbar-breadcrumbs"></div></div></div>';
      const handle = install();

      handle.publicApi.render();

      const host = document.querySelector(".shell .topbar-breadcrumbs");
      expect(host).not.toBeNull();
      expect(host?.textContent ?? "").toContain("唠嗑模式");
      expect(host?.textContent ?? "").not.toContain("项目模式");
    });

    it("writes the project mode label into the topbar breadcrumbs", () => {
      document.documentElement.dataset.laolaoMode = "project";
      document.body.innerHTML =
        '<div class="shell shell--chat"><div class="topbar"><div class="topbar-breadcrumbs"></div></div></div>';
      const handle = install();

      handle.publicApi.render();

      const host = document.querySelector(".shell .topbar-breadcrumbs");
      expect(host?.textContent ?? "").toContain("项目模式");
      expect(host?.textContent ?? "").not.toContain("唠嗑模式");
    });

    it("falls back to the chat pane header when no topbar breadcrumbs exist", () => {
      document.body.innerHTML =
        '<main class="shell shell--chat"><div class="chat-pane"><div class="chat-pane__header"></div></div></main>';
      const handle = install();

      handle.publicApi.render();

      const header = document.querySelector(".chat-pane__header");
      expect(header?.textContent ?? "").toContain("唠嗑模式");
    });

    it("does not duplicate the label on repeated renders", () => {
      document.body.innerHTML =
        '<div class="shell shell--chat"><div class="topbar"><div class="topbar-breadcrumbs"></div></div></div>';
      const handle = install();

      handle.publicApi.render();
      handle.publicApi.render();
      handle.publicApi.render();

      const text = document.querySelector(".shell .topbar-breadcrumbs")?.textContent ?? "";
      expect(text.split("唠嗑模式").length - 1).toBe(1);
    });

    it("is a no-op without any breadcrumb host", () => {
      const handle = install();

      expect(() => handle.publicApi.render()).not.toThrow();
      expect(document.body.textContent ?? "").not.toContain("项目模式");
    });
  });

  describe("render() fallback workspace rail", () => {
    it("mounts exactly one fallback rail inside the chat workbench", () => {
      document.body.innerHTML =
        '<main class="shell shell--chat"><div class="chat-workbench"></div></main>';
      const handle = install();

      handle.publicApi.render();

      const workbench = document.querySelector(".chat-workbench");
      const rails = workbench?.querySelectorAll(FALLBACK_RAIL_SELECTOR) ?? [];
      expect(rails.length).toBe(1);
    });

    it("mounts the fallback rail idempotently across renders", () => {
      document.body.innerHTML =
        '<main class="shell shell--chat"><div class="chat-workbench"></div></main>';
      const handle = install();

      handle.publicApi.render();
      const firstRail = document.querySelector(FALLBACK_RAIL_SELECTOR);
      handle.publicApi.render();
      handle.publicApi.render();

      expect(document.querySelectorAll(FALLBACK_RAIL_SELECTOR).length).toBe(1);
      expect(document.querySelector(FALLBACK_RAIL_SELECTOR)).toBe(firstRail);
    });

    it("does not mount a fallback rail when a primary rail is present", () => {
      document.body.innerHTML =
        '<main class="shell shell--chat"><div class="chat-workbench"><aside class="chat-workspace-rail"></aside></div></main>';
      const handle = install();

      handle.publicApi.render();

      expect(document.querySelectorAll(FALLBACK_RAIL_SELECTOR).length).toBe(0);
      expect(document.querySelectorAll(".chat-workspace-rail").length).toBe(1);
    });

    it("does not mount a fallback rail without a chat workbench", () => {
      const handle = install();

      handle.publicApi.render();

      expect(document.querySelector(FALLBACK_RAIL_SELECTOR)).toBeNull();
    });
  });

  describe("dispose()", () => {
    it("disconnects the Pinkie.domWatch observer", () => {
      const disconnect = vi.fn();
      const observe = vi.fn();
      const createObserver = vi.fn(() => ({ observe, disconnect }));
      setPinkie(window, { domWatch: { createObserver } });

      const handle = install();
      expect(createObserver).toHaveBeenCalled();
      expect(disconnect).not.toHaveBeenCalled();

      disposeTracked(handle);

      expect(disconnect).toHaveBeenCalled();
    });

    it("removes every laolao:modechange listener it added", () => {
      const winAdd = vi.spyOn(window, "addEventListener");
      const winRemove = vi.spyOn(window, "removeEventListener");
      const docAdd = vi.spyOn(document, "addEventListener");
      const docRemove = vi.spyOn(document, "removeEventListener");

      const handle = install();

      const added = [
        ...winAdd.mock.calls.filter(([type]) => type === MODE_CHANGE_EVENT).map(([, l]) => l),
        ...docAdd.mock.calls.filter(([type]) => type === MODE_CHANGE_EVENT).map(([, l]) => l),
      ];
      expect(added.length).toBeGreaterThan(0);

      disposeTracked(handle);

      const removed = [
        ...winRemove.mock.calls.filter(([type]) => type === MODE_CHANGE_EVENT).map(([, l]) => l),
        ...docRemove.mock.calls.filter(([type]) => type === MODE_CHANGE_EVENT).map(([, l]) => l),
      ];
      for (const listener of added) {
        expect(removed).toContain(listener);
      }
    });

    it("does not dismiss the shell menu on handled or composing Escape and closes on Tab", () => {
      document.body.innerHTML =
        '<div class="shell"><aside class="sidebar"><nav class="sidebar-nav"><span class="nav-item--home">概览</span></nav>' +
        FOOTER_MARKUP +
        '</aside><button id="outside">其他</button></div>';
      const handle = install();
      handle.publicApi.render();
      const trigger = document.querySelector<HTMLButtonElement>(".laolao-footer-more")!;
      const menu = document.querySelector<HTMLElement>(".laolao-footer-overflow")!;
      const outside = document.querySelector<HTMLButtonElement>("#outside")!;
      trigger.click();
      expect(menu.hidden).toBe(false);
      outside.focus();
      const composing = new KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
        cancelable: true,
        isComposing: true,
      });
      outside.dispatchEvent(composing);
      expect(menu.hidden).toBe(false);
      const handled = new KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
        cancelable: true,
      });
      handled.preventDefault();
      outside.dispatchEvent(handled);
      expect(menu.hidden).toBe(false);
      outside.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true }));
      expect(menu.hidden).toBe(true);
      expect(document.activeElement).toBe(outside);
    });

    it("closes the footer menu and leaves nothing expanded", () => {
      const handle = install();
      expect(() => handle.publicApi.closeFooterMenu()).not.toThrow();

      disposeTracked(handle);

      expect(document.querySelector('[aria-expanded="true"]')).toBeNull();
      expect(() => handle.publicApi.closeFooterMenu()).not.toThrow();
    });

    it("deletes window.Pinkie.classicShell but keeps the rest of window.Pinkie", () => {
      const disconnect = vi.fn();
      const domWatch = { createObserver: vi.fn(() => ({ observe: vi.fn(), disconnect })) };
      setPinkie(window, { domWatch });

      const handle = install();
      expect(pinkieOf(window)?.classicShell).toBe(handle.publicApi);

      disposeTracked(handle);

      const pinkie = pinkieOf(window);
      expect(pinkie?.classicShell).toBeUndefined();
      expect(pinkie !== undefined && "classicShell" in pinkie).toBe(false);
      expect(pinkie?.domWatch).toBe(domWatch);
    });

    it("does not delete a classicShell that was replaced by someone else", () => {
      const handle = install();
      const replacement = { render: vi.fn(), activeMode: vi.fn(), closeFooterMenu: vi.fn() };
      const pinkie = pinkieOf(window);
      if (pinkie !== undefined) {
        pinkie.classicShell = replacement;
      }

      disposeTracked(handle);

      expect(pinkieOf(window)?.classicShell).toBe(replacement);
    });

    it("stops mode change events from re-rendering after dispose", () => {
      document.body.innerHTML =
        '<div class="shell shell--chat"><div class="topbar"><div class="topbar-breadcrumbs"></div></div></div>';
      const handle = install();
      handle.publicApi.render();
      disposeTracked(handle);

      const host = document.querySelector(".shell .topbar-breadcrumbs");
      if (host !== null) {
        host.textContent = "";
      }
      document.documentElement.dataset.laolaoMode = "project";
      window.dispatchEvent(new CustomEvent(MODE_CHANGE_EVENT, { detail: { mode: "project" } }));
      document.dispatchEvent(new CustomEvent(MODE_CHANGE_EVENT, { detail: { mode: "project" } }));

      expect(host?.textContent ?? "").not.toContain("项目模式");
    });
  });
});
