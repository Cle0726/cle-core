/// <reference types="vite/client" />

import { expect, it } from "vitest";
import base from "../base.css?raw";
import classicShell from "../classic-shell.css?raw";
import layout from "../layout.css?raw";
import mobileLayout from "../layout.mobile.css?raw";
import skin from "../skin-metre.css?raw";
import subtraction from "../skin-ui-subtraction.css?raw";
import boardCss from "./730-metre-board.css?raw";
import sideLayout from "./859-side-layout.css?raw";

function fixture(theme: "light" | "dark", mode = "metre") {
  const frame = document.createElement("iframe");
  frame.style.cssText = "width:1440px;height:900px;border:0";
  document.body.append(frame);
  const doc = frame.contentDocument!;
  const win = frame.contentWindow!;
  const root = doc.documentElement;
  root.dataset.laolaoMode = mode;
  root.dataset.themeMode = theme;
  root.toggleAttribute("data-pinkie-night", theme === "dark");
  root.dataset.laolaoClassicShell = "1";
  root.dataset.metreBoard = "dock";
  root.style.setProperty("--metre-board-w", "420px");
  const style = doc.createElement("style");
  style.textContent = [
    base,
    layout,
    mobileLayout,
    classicShell,
    skin,
    subtraction,
    boardCss,
    sideLayout,
  ].join("\n");
  doc.head.append(style);
  doc.body.innerHTML =
    '<div class="shell shell--chat"><main class="content content--chat"></main></div>' +
    '<section class="pk-metre-board is-docked"></section>' +
    '<div class="pk-metre-quick"></div><button class="pk-metre-nav"></button>';
  const main = doc.querySelector("main.content")!;
  const board = doc.querySelector(".pk-metre-board")!;
  return { frame, doc, win, root, main, board };
}

it.each(["light", "dark"] as const)(
  "keeps the dock's right reservation in lockstep with its width (%s)",
  (theme) => {
    const { frame, win, root, main, board } = fixture(theme);
    try {
      expect(win.getComputedStyle(board).display).toBe("flex");
      expect(win.getComputedStyle(main).marginRight).toBe("420px");
      expect(win.getComputedStyle(main).transitionProperty).toBe("margin-bottom");
      // Read the old geometry first, then resize as the board's splitter does.
      main.getBoundingClientRect();
      root.style.setProperty("--metre-board-w", "500px");
      expect(win.getComputedStyle(main).marginRight).toBe("500px");
      expect(
        main.getAnimations().filter((animation) => "transitionProperty" in animation),
      ).toHaveLength(0);
    } finally {
      frame.remove();
    }
  },
);

it.each(["light", "dark"] as const)(
  "does not reserve chat space or expose Metre UI outside Metre (%s)",
  (theme) => {
    const { frame, doc, win, root, main, board } = fixture(theme, "chat");
    try {
      expect(win.getComputedStyle(board).display).toBe("none");
      expect(win.getComputedStyle(doc.querySelector(".pk-metre-quick")!).display).toBe("none");
      expect(win.getComputedStyle(doc.querySelector(".pk-metre-nav")!).display).toBe("none");
      // A mode switch can hide the board before boot code clears the old marker.
      expect(win.getComputedStyle(main).marginRight).toBe("0px");
      root.removeAttribute("data-metre-board");
      expect(win.getComputedStyle(main).transitionProperty).toBe("margin-bottom, margin-right");
    } finally {
      frame.remove();
    }
  },
);

it.each(["light", "dark"] as const)(
  "reserves the board's exact width even while the Product classic-shell stylesheet still owns margin-right (%s)",
  (theme) => {
    const { frame, doc, win, root, main } = fixture(theme);
    try {
      // Product's retained classic shell is loaded after the compiled bundle
      // and resolves the rail token with an existing !important declaration.
      const legacy = doc.createElement("style");
      legacy.textContent =
        'html[data-laolao-classic-shell="1"] .shell.shell--chat > main.content { margin-right: var(--laolao-classic-rail-width) !important; }';
      doc.head.append(legacy);
      const railWidth = win.getComputedStyle(root).getPropertyValue("--laolao-classic-rail-width");
      expect(win.getComputedStyle(main).marginRight).toBe("420px");
      root.style.setProperty("--metre-board-w", "500px");
      expect(win.getComputedStyle(main).marginRight).toBe("500px");
      expect(win.getComputedStyle(root).getPropertyValue("--laolao-classic-rail-width")).toBe(
        railWidth,
      );
      // Mode and dock changes must release the reservation rather than leave
      // it sticky on the normal chat surface.
      const released = () => {
        // Releasing the board allows the ordinary shell's horizontal
        // transition again; inspect the settled margin, not the old frame.
        expect(
          win.getComputedStyle(main).getPropertyValue("--laolao-classic-rail-width").trim(),
        ).not.toBe("500px");
        main.getBoundingClientRect();
        for (const animation of main.getAnimations()) {
          animation.finish();
        }
        expect(win.getComputedStyle(main).marginRight).not.toBe("500px");
      };
      root.dataset.laolaoMode = "chat";
      released();
      root.dataset.laolaoMode = "metre";
      root.dataset.metreBoard = "overlay";
      released();
    } finally {
      frame.remove();
    }
  },
);
