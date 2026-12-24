// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const css = readFileSync(join(import.meta.dirname, "730-metre-board.css"), "utf8");

describe("K6 730-metre-board boot stylesheet", () => {
  let style: HTMLStyleElement;
  let host: HTMLDivElement;
  let previousMode: string | null;
  let previousNight: string | null;
  let previousThemeMode: string | null;
  let previousBoard: string | null;

  beforeEach(() => {
    const root = document.documentElement;
    previousMode = root.getAttribute("data-laolao-mode");
    previousNight = root.getAttribute("data-pinkie-night");
    previousThemeMode = root.getAttribute("data-theme-mode");
    previousBoard = root.getAttribute("data-metre-board");
    root.setAttribute("data-laolao-mode", "metre");
    root.removeAttribute("data-pinkie-night");
    root.removeAttribute("data-theme-mode");
    root.removeAttribute("data-metre-board");
    style = document.createElement("style");
    style.textContent = css;
    document.head.append(style);
    host = document.createElement("div");
    document.body.append(host);
  });

  afterEach(() => {
    host.remove();
    style.remove();
    const root = document.documentElement;
    const restore = (attr: string, val: string | null) => {
      if (val === null) {
        root.removeAttribute(attr);
      } else {
        root.setAttribute(attr, val);
      }
    };
    restore("data-laolao-mode", previousMode);
    restore("data-pinkie-night", previousNight);
    restore("data-theme-mode", previousThemeMode);
    restore("data-metre-board", previousBoard);
  });

  it("styles the Metre board in Metre mode and hides board/quick/nav outside Metre", () => {
    const board = document.createElement("section");
    board.className = "pk-metre-board";
    const quick = document.createElement("div");
    quick.className = "pk-metre-quick";
    const nav = document.createElement("button");
    nav.className = "pk-metre-nav";
    host.append(board, quick, nav);

    expect(getComputedStyle(board).position).toBe("fixed");
    expect(getComputedStyle(board).display).toBe("flex");

    board.hidden = true;
    expect(getComputedStyle(board).display).toBe("none");
    board.hidden = false;

    document.documentElement.setAttribute("data-laolao-mode", "chat");
    expect(getComputedStyle(board).display).toBe("none");
    expect(getComputedStyle(quick).display).toBe("none");
    expect(getComputedStyle(nav).display).toBe("none");
  });

  it("defines day and dark status palette tokens across night/dark attributes", () => {
    const root = document.documentElement;
    expect(getComputedStyle(root).getPropertyValue("--metre-v1").trim().toLowerCase()).toBe(
      "#2f4bb0",
    );

    root.setAttribute("data-pinkie-night", "1");
    expect(getComputedStyle(root).getPropertyValue("--metre-v1").trim().toLowerCase()).toBe(
      "#93a5ee",
    );

    root.removeAttribute("data-pinkie-night");
    root.setAttribute("data-theme-mode", "dark");
    expect(getComputedStyle(root).getPropertyValue("--metre-v1").trim().toLowerCase()).toBe(
      "#93a5ee",
    );
  });

  it("reserves main.content right margin when docked without !important", () => {
    const main = document.createElement("main");
    main.className = "content";
    host.append(main);
    document.documentElement.setAttribute("data-metre-board", "dock");
    document.documentElement.style.setProperty("--metre-board-w", "420px");
    try {
      expect(getComputedStyle(main).marginRight).toBe("var(--metre-board-w, 0px)");
    } finally {
      document.documentElement.style.removeProperty("--metre-board-w");
    }
  });

  it("changes the dock margin immediately while preserving the vertical transition", () => {
    const main = document.createElement("main");
    main.className = "content";
    host.append(main);
    const layout = document.createElement("style");
    layout.textContent = readFileSync(join(import.meta.dirname, "../layout.css"), "utf8");
    document.head.prepend(layout);
    try {
      document.documentElement.setAttribute("data-metre-board", "dock");
      expect(getComputedStyle(main).transitionProperty).toBe("margin-bottom");
    } finally {
      layout.remove();
    }
  });

  it("does not reserve the dock margin in another mode with a stale marker", () => {
    const main = document.createElement("main");
    main.className = "content";
    host.append(main);
    document.documentElement.setAttribute("data-laolao-mode", "chat");
    document.documentElement.setAttribute("data-metre-board", "dock");
    expect(getComputedStyle(main).marginRight).not.toBe("var(--metre-board-w, 0px)");
  });

  it("obeys UI red lines: no !important, no :host-context, no light-dark(), no third-party brands", () => {
    const stripped = css.replace(/\/\*[\s\S]*?\*\//g, "");
    expect(stripped).not.toContain("!important");
    expect(stripped).not.toContain(":host-context");
    expect(stripped).not.toContain("light-dark(");
    expect(stripped).not.toMatch(/\b(openclaw|claude|openai|anthropic|codex)\b/i);
  });
});
