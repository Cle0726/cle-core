import { describe, expect, it } from "vitest";
import backdrop from "../../styles/metre-backdrop.css?raw";
import skin from "../../styles/skin-metre.css?raw";

const transparent = [
  "body",
  ".shell",
  "main.content",
  ".card.chat",
  ".chat-main",
  ".chat-thread",
  ".chat-workbench",
  ".chat-workbench__main",
  ".chat-split-container",
  ".laolao-startup-home",
  ".agent-chat__welcome",
];
const sidebarSurfaces = [".shell-nav", "aside.sidebar", ".sidebar-shell"];
const solid = [
  "html",
  ...sidebarSurfaces,
  ".topbar",
  ".dashboard-header",
  ".solid-control",
  ".solid-scroll",
];
const transparentChrome = [".topnav-shell", ".topnav-shell__content"];

describe("Metre backdrop with native skin cascade", () => {
  it.each([
    ["light", false],
    ["light", true],
    ["dark", false],
    ["dark", true],
  ] as const)("keeps score-paper surfaces equal in %s (skin first: %s)", (theme, skinFirst) => {
    const frame = document.createElement("iframe");
    document.body.append(frame);
    try {
      const doc = frame.contentDocument!;
      const view = frame.contentWindow!;
      // Load the production styles together, not a stripped or simulated skin.
      doc.open();
      doc.write(`<html data-laolao-mode="metre" data-theme="${theme}"><head>
        <style>${skinFirst ? skin : backdrop}\n${skinFirst ? backdrop : skin}</style></head><body>
        <header class="topbar"><div class="topnav-shell"><div class="topnav-shell__content">
        <div class="dashboard-header"><button>Control</button></div></div></div></header>
        <div class="shell"><div class="shell-nav"><openclaw-app-sidebar><aside class="sidebar"><div class="sidebar-shell"></div></aside></openclaw-app-sidebar></div>
        <main class="content"><div class="card chat"><div class="chat-main">
        <div class="chat-thread"><div class="solid-control" style="background:var(--metre-bg)"></div></div>
        <div class="chat-workbench"><div class="chat-workbench__main">
        <div class="solid-scroll" style="background:var(--metre-bg);overflow-y:auto;max-height:100px"></div>
        </div></div><div class="chat-split-container"></div><div class="laolao-startup-home"></div>
        <div class="agent-chat__welcome"></div></div></div></main></div></body></html>`);
      doc.close();
      const colors = (selectors: string[]) =>
        selectors.map(
          (selector) => view.getComputedStyle(doc.querySelector(selector)!).backgroundColor,
        );
      const selectors = [...transparent, ...solid, ...transparentChrome];
      const before = colors(selectors);
      const palette = theme === "dark" ? "rgb(21, 21, 20)" : "rgb(247, 246, 243)";
      expect(before[0]).toBe(palette);
      expect(before.slice(-4, -2)).toEqual([palette, palette]);
      doc.documentElement.setAttribute("data-pk-metre-backdrop", "");
      expect(colors(transparent)).toEqual(transparent.map(() => "rgba(0, 0, 0, 0)"));
      // The later Metre skin paints the sidebar a distinct color without the
      // backdrop. Legacy backdrop overrides only those surfaces to the
      // root score-paper color while the canvas is active.
      const sidePalette = theme === "dark" ? "rgb(17, 17, 16)" : "rgb(240, 239, 235)";
      expect(
        before.slice(transparent.length + 1, transparent.length + 1 + sidebarSurfaces.length),
      ).toEqual(sidebarSurfaces.map(() => sidePalette));
      expect(colors(solid)).toEqual(solid.map(() => palette));
      expect(colors(transparentChrome)).toEqual(transparentChrome.map(() => "rgba(0, 0, 0, 0)"));
      expect(
        view
          .getComputedStyle(doc.querySelector("aside.sidebar")!)
          .getPropertyValue("--metre-side")
          .trim(),
      ).toBe(theme === "dark" ? "#111110" : "#f0efeb");
      expect(view.getComputedStyle(doc.querySelector(".topbar")!).pointerEvents).toBe("none");
      expect(view.getComputedStyle(doc.querySelector(".topbar button")!).pointerEvents).toBe(
        "auto",
      );
      const images = transparent.map(
        (selector) => view.getComputedStyle(doc.querySelector(selector)!).backgroundImage,
      );
      expect(images).toEqual(transparent.map(() => "none"));
      doc.documentElement.removeAttribute("data-pk-metre-backdrop");
      expect(colors(selectors)).toEqual(before);
      doc.documentElement.setAttribute("data-laolao-mode", "chat");
      const otherMode = colors(selectors);
      doc.documentElement.setAttribute("data-pk-metre-backdrop", "");
      expect(colors(selectors)).toEqual(otherMode);
    } finally {
      frame.remove();
    }
  });
});
