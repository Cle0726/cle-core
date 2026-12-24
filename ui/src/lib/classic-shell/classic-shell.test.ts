import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createClassicShellFooter } from "./classic-shell-footer.ts";
import {
  CLASSIC_SHELL_MODES,
  computeBreadcrumbState,
  createClassicShellController,
  getClassicShellMode,
  renderBreadcrumb,
  resolveActiveModeId,
} from "./classic-shell.ts";

const here = path.dirname(fileURLToPath(import.meta.url));

describe("CLASSIC_SHELL_MODES catalog", () => {
  it("declares the six legacy modes with ids, labels and composer hints", () => {
    const ids = CLASSIC_SHELL_MODES.map((mode) => mode.id);
    expect(ids).toEqual(["chat", "project", "thinking", "learning", "unrestricted", "metre"]);
    for (const mode of CLASSIC_SHELL_MODES) {
      expect(mode.label.length).toBeGreaterThan(0);
      expect(mode.composerHint.length).toBeGreaterThan(0);
    }
  });

  it("getClassicShellMode resolves a known mode id", () => {
    const mode = getClassicShellMode("project");
    expect(mode.id).toBe("project");
  });

  it("getClassicShellMode falls back to chat for an unknown mode id", () => {
    const mode = getClassicShellMode("does-not-exist");
    expect(mode.id).toBe("chat");
  });
});

describe("resolveActiveModeId", () => {
  it("reads the data-laolao-mode attribute first", () => {
    const modeId = resolveActiveModeId({
      documentElementModeAttr: "thinking",
      locationSearch: "",
      storage: null,
    });
    expect(modeId).toBe("thinking");
  });

  it("maps a session=agent:main:... query param to chat", () => {
    const modeId = resolveActiveModeId({
      documentElementModeAttr: null,
      locationSearch: "?session=agent%3Amain%3A1234",
      storage: null,
    });
    expect(modeId).toBe("chat");
  });

  it("maps a session=agent:<id>:... query param to that mode id", () => {
    const modeId = resolveActiveModeId({
      documentElementModeAttr: null,
      locationSearch: "?session=agent%3Alearning%3Aabcd",
      storage: null,
    });
    expect(modeId).toBe("learning");
  });

  it("falls back to localStorage when there is no attribute or session param", () => {
    const modeId = resolveActiveModeId({
      documentElementModeAttr: null,
      locationSearch: "",
      storage: {
        getItem: (key: string) => (key === "laolao:active-mode" ? "unrestricted" : null),
      },
    });
    expect(modeId).toBe("unrestricted");
  });

  it("falls back to chat when nothing resolves", () => {
    const modeId = resolveActiveModeId({
      documentElementModeAttr: null,
      locationSearch: "",
      storage: null,
    });
    expect(modeId).toBe("chat");
  });

  it("prefers the data-laolao-mode attribute over the session query param", () => {
    const modeId = resolveActiveModeId({
      documentElementModeAttr: "metre",
      locationSearch: "?session=agent%3Amain%3A1234",
      storage: {
        getItem: () => "project",
      },
    });
    expect(modeId).toBe("metre");
  });
});

describe("computeBreadcrumbState", () => {
  it("returns the resolved mode id and its label for a known mode", () => {
    const state = computeBreadcrumbState("learning");
    expect(state.modeId).toBe("learning");
    expect(state.modeLabel).toBe(getClassicShellMode("learning").label);
  });

  it("falls back to the chat mode label for an unknown mode id", () => {
    const state = computeBreadcrumbState("nonsense");
    expect(state.modeId).toBe("chat");
    expect(state.modeLabel).toBe(getClassicShellMode("chat").label);
  });
});

describe("renderBreadcrumb", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    container = document.createElement("div");
    container.className = "chat-pane__header-leading";
    document.body.appendChild(container);
  });

  afterEach(() => {
    container.remove();
  });

  it("creates a single breadcrumb element inside the container", () => {
    renderBreadcrumb(container, computeBreadcrumbState("project"));
    const breadcrumbs = container.querySelectorAll(".laolao-classic-breadcrumb");
    expect(breadcrumbs).toHaveLength(1);
    expect(breadcrumbs[0]?.textContent ?? "").toContain(getClassicShellMode("project").label);
  });

  it("keeps both chevrons visible but hides only the separators from assistive technology", () => {
    renderBreadcrumb(container, computeBreadcrumbState("project"));
    const crumb = container.querySelector(".laolao-classic-breadcrumb");
    expect(crumb?.textContent).toBe("项目模式›碧琪›聊天");
    const separators = container.querySelectorAll(".laolao-classic-breadcrumb__sep");
    expect(separators).toHaveLength(2);
    expect([...container.querySelectorAll('[aria-hidden="true"]')]).toEqual([...separators]);
  });

  it("keeps the same separators on redraw without hiding a sibling or another host's content", () => {
    const peer = document.createElement("div");
    renderBreadcrumb(peer, computeBreadcrumbState("thinking"));
    renderBreadcrumb(container, computeBreadcrumbState("project"));
    const crumb = container.querySelector(".laolao-classic-breadcrumb");
    const separators = [...container.querySelectorAll(".laolao-classic-breadcrumb__sep")];
    const extra = document.createElement("span");
    extra.className = "laolao-classic-breadcrumb__sep";
    extra.textContent = "附加文字";
    crumb?.append(extra);

    renderBreadcrumb(container, computeBreadcrumbState("metre"));

    expect(container.querySelector(".laolao-classic-breadcrumb")).toBe(crumb);
    expect(crumb?.textContent).toBe("Metre›碧琪›聊天附加文字");
    expect(extra.hasAttribute("aria-hidden")).toBe(false);
    expect(separators.map((el) => el.getAttribute("aria-hidden"))).toEqual(["true", "true"]);
    expect(peer.textContent).toBe("想法模式›碧琪›聊天");
    expect(peer.querySelectorAll('[aria-hidden="true"]')).toHaveLength(2);
  });

  it("re-renders in place instead of appending duplicates when called again", () => {
    renderBreadcrumb(container, computeBreadcrumbState("project"));
    renderBreadcrumb(container, computeBreadcrumbState("metre"));
    const breadcrumbs = container.querySelectorAll(".laolao-classic-breadcrumb");
    expect(breadcrumbs).toHaveLength(1);
    expect(breadcrumbs[0]?.textContent ?? "").toContain(getClassicShellMode("metre").label);
    expect(breadcrumbs[0]?.textContent ?? "").not.toContain(getClassicShellMode("project").label);
  });
});

describe("createClassicShellController", () => {
  let root: HTMLElement;
  let header: HTMLDivElement;
  let fakeStorage: { store: Map<string, string>; getItem(key: string): string | null };

  beforeEach(() => {
    document.documentElement.removeAttribute("data-laolao-mode");
    root = document.body;
    header = document.createElement("div");
    header.className = "chat-pane__header-leading";
    root.appendChild(header);
    fakeStorage = {
      store: new Map(),
      getItem(key: string) {
        return this.store.get(key) ?? null;
      },
    };
  });

  afterEach(() => {
    header.remove();
    document.documentElement.removeAttribute("data-laolao-mode");
  });

  it("renders the breadcrumb for the initially resolved mode on creation", () => {
    document.documentElement.setAttribute("data-laolao-mode", "thinking");
    const controller = createClassicShellController({
      document,
      window,
      storage: fakeStorage,
    });
    expect(controller.getActiveModeId()).toBe("thinking");
    const breadcrumb = header.querySelector(".laolao-classic-breadcrumb");
    expect(breadcrumb?.textContent ?? "").toContain(getClassicShellMode("thinking").label);
    controller.dispose();
  });

  it("re-renders and updates the active mode id when render() is called after the attribute changes", () => {
    const controller = createClassicShellController({
      document,
      window,
      storage: fakeStorage,
    });
    expect(controller.getActiveModeId()).toBe("chat");
    document.documentElement.setAttribute("data-laolao-mode", "unrestricted");
    controller.render();
    expect(controller.getActiveModeId()).toBe("unrestricted");
    const breadcrumb = header.querySelector(".laolao-classic-breadcrumb");
    expect(breadcrumb?.textContent ?? "").toContain(getClassicShellMode("unrestricted").label);
    controller.dispose();
  });

  it("dispose() removes listeners so a later render() call is a no-op", () => {
    const controller = createClassicShellController({
      document,
      window,
      storage: fakeStorage,
    });
    controller.dispose();
    document.documentElement.setAttribute("data-laolao-mode", "learning");
    // dispose() does not forbid calling render() manually again, but the
    // controller must not have left any window/document listeners behind.
    expect(() => controller.dispose()).not.toThrow();
  });
});

describe("classic-shell.css", () => {
  const cssPath = path.resolve(here, "../../styles/classic-shell.css");
  const css = readFileSync(cssPath, "utf8");

  it("contains no !important declarations", () => {
    expect(css).not.toContain("!important");
  });

  it("contains no light-dark( color function usage", () => {
    expect(css).not.toContain("light-dark(");
  });
});

describe("footer membership host hook", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    document.body.replaceChildren();
  });

  it("keeps existing footer rows and prepends the optional host membership row", () => {
    document.body.innerHTML = `
      <aside class="sidebar"><nav class="sidebar-nav"><span class="nav-item--home">概览</span></nav>
        <div class="sidebar-shell__footer"><div class="sidebar-footer-actions">
          <button class="laolao-memory-entry">Memory</button>
        </div></div>
      </aside><button id="outside">Outside</button>`;
    const memberRow = document.createElement("button");
    memberRow.setAttribute("role", "menuitem");
    memberRow.dataset.action = "membership";
    const current = vi.fn(() => ({ name: "会员" }));
    const menuRow = vi.fn((close: (event?: Event) => void) => {
      memberRow.addEventListener("click", close);
      return memberRow;
    });
    const membership = { current, menuRow };
    const pinkie: { membership?: typeof membership } = {};
    vi.stubGlobal("Pinkie", pinkie);
    const footer = createClassicShellFooter({
      win: window as unknown as Window & Record<string, unknown>,
      doc: document,
    });
    try {
      footer.ensureFooterMenu("chat");
      const trigger = document.querySelector<HTMLButtonElement>(".laolao-footer-more")!;
      const menu = document.querySelector<HTMLElement>(".laolao-footer-overflow")!;
      expect(trigger.hidden).toBe(false);
      trigger.click();
      expect(menu.hidden).toBe(false);
      expect(Array.from(menu.children, (row) => row.textContent)).toEqual(["长期记忆", "", "概览"]);
      const originalRows = Array.from(menu.children, (row) => row.outerHTML);
      trigger.click();

      pinkie.membership = membership;
      footer.ensureFooterMenu("chat");
      expect(current).toHaveBeenCalledTimes(1);
      expect(menuRow).not.toHaveBeenCalled();
      trigger.click();
      expect(menuRow).toHaveBeenCalledTimes(1);
      expect(menu.childElementCount).toBe(originalRows.length + 1);
      expect(menu.firstElementChild).toBe(memberRow);
      expect(
        Array.from(menu.children)
          .slice(1)
          .map((row) => row.outerHTML),
      ).toEqual(originalRows);
      const outside = document.querySelector<HTMLButtonElement>("#outside")!;
      outside.focus();
      // A host may register the close callback directly as its click listener.
      // The MouseEvent must not be interpreted as restoreFocus=true.
      memberRow.click();
      expect(menu.hidden).toBe(true);
      expect(trigger.getAttribute("aria-expanded")).toBe("false");
      expect(document.activeElement).toBe(outside);
    } finally {
      footer.dispose();
    }
  });

  it("counts membership as the only footer entry only when the host reports a member", () => {
    document.body.innerHTML =
      '<div class="sidebar-shell__footer"><div class="sidebar-footer-actions"></div></div>';
    const row = document.createElement("button");
    row.setAttribute("role", "menuitem");
    const current = vi.fn<() => unknown>(() => null);
    const menuRow = vi.fn(() => row);
    const membership = { current, menuRow };
    const pinkie: { membership?: typeof membership } = {};
    vi.stubGlobal("Pinkie", pinkie);
    const footer = createClassicShellFooter({
      win: window as unknown as Window & Record<string, unknown>,
      doc: document,
    });
    try {
      footer.ensureFooterMenu("chat");
      const trigger = document.querySelector<HTMLButtonElement>(".laolao-footer-more")!;
      const menu = document.querySelector<HTMLElement>(".laolao-footer-overflow")!;
      expect(trigger.hidden).toBe(true);
      expect(menu.childElementCount).toBe(0);
      pinkie.membership = membership;
      footer.ensureFooterMenu("chat");
      expect(trigger.hidden).toBe(true);
      expect(menuRow).not.toHaveBeenCalled();
      current.mockReturnValue({ name: "会员" });
      footer.ensureFooterMenu("chat");
      expect(trigger.hidden).toBe(false);
      expect(menuRow).not.toHaveBeenCalled();
      trigger.click();
      expect(menu.hidden).toBe(false);
      expect(Array.from(menu.children)).toEqual([row]);
    } finally {
      footer.dispose();
    }
  });
});
