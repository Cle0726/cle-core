/// <reference types="vite/client" />

import { describe, expect, it } from "vitest";
import baseStyles from "../styles.css?inline";

const bootStyles = import.meta.glob("./boot/*.css", {
  eager: true,
  query: "?inline",
  import: "default",
}) as Record<string, string>;
const controlStyles =
  baseStyles +
  Object.keys(bootStyles)
    .toSorted()
    .map((file) => bootStyles[file])
    .join("\n");

const fixture = `
  <div class="shell shell--chat shell--nav-collapsed">
    <div class="topbar"><button class="topbar-nav-toggle">menu</button></div>
    <nav class="shell-nav"><aside class="sidebar sidebar--collapsed"></aside></nav>
    <main class="content"><div class="chat-workbench">
      <div class="chat-workbench__main"><div class="chat-main"><div class="agent-chat__composer-shell">composer</div></div></div>
      <aside class="chat-workspace-rail">rail</aside>
    </div></main>
    <div class="shell-nav-backdrop"></div>
  </div>`;

describe("native workspace dock layout after UI subtraction retirement", () => {
  it.each([640, 820])("keeps the %ipx split content wide and menu as an overlay", (width) => {
    const frame = document.createElement("iframe");
    frame.style.cssText = `width:${width}px;height:600px;border:0`;
    document.body.append(frame);
    try {
      const doc = frame.contentDocument!;
      const view = frame.contentWindow!;
      const root = doc.documentElement;
      const style = doc.createElement("style");
      style.textContent = controlStyles;
      doc.head.append(style);
      doc.body.innerHTML = fixture;
      root.setAttribute("data-laolao-classic-shell", "1");
      root.setAttribute("data-laolao-mode", "chat");
      const css = (selector: string) => view.getComputedStyle(doc.querySelector(selector)!);
      const rect = (selector: string) => doc.querySelector(selector)!.getBoundingClientRect();
      for (const attribute of [
        "data-laolao-workspace-split",
        "data-laolao-workspace-dock",
        "data-laolao-browser-workspace",
      ]) {
        root.setAttribute(attribute, "1");
        const shell = doc.querySelector(".shell")!;
        const sidebar = doc.querySelector(".sidebar")!;
        for (const expanded of [false, true]) {
          shell.classList.toggle("shell--nav-drawer-open", expanded);
          sidebar.classList.toggle("sidebar--collapsed", !expanded);
          shell.classList.toggle("shell--nav-collapsed", !expanded);
          expect(css(".shell").gridTemplateColumns.split(" ")).toHaveLength(1);
          expect(rect(".agent-chat__composer-shell").width).toBe(width === 640 ? 564 : 680);
          expect(rect(".topbar").width).toBe(width);
          expect(rect("main.content").x).toBe(0);
          expect(css(".shell-nav").position).toBe("absolute");
          expect(css(".shell-nav").visibility).toBe(expanded ? "visible" : "hidden");
          expect(css(".sidebar").display).toBe(expanded ? "flex" : "none");
          expect(css(".shell-nav-backdrop").display).toBe("none");
          expect(css(".chat-workspace-rail").display).toBe("flex");
          expect(rect(".chat-workspace-rail").right).toBeLessThanOrEqual(width);
        }
        root.removeAttribute(attribute);
      }
    } finally {
      frame.remove();
    }
  });

  // This is the legacy classic-shell cascade conflict, not an alternate
  // implementation of the new styles. The actual Product stylesheet is
  // tested independently alongside all of Product's active head links.
  it.each([640, 820])("keeps the %ipx content and header across legacy tracks", async (width) => {
    const frame = document.createElement("iframe");
    frame.style.cssText = `width:${width}px;height:600px;border:0`;
    document.body.append(frame);
    const legacyCss = `
      html[data-laolao-classic-shell="1"]:not([data-laolao-workspace-dock="1"]) .shell.shell--chat:not(:has(> .shell-nav .sidebar.sidebar--collapsed)) {
        grid-template-columns: 258px minmax(0, 1fr) !important;
        grid-template-areas: "nav topbar" "nav content" !important;
      }
      @media (max-width: 920px) {
        html[data-laolao-classic-shell="1"] .shell.shell--chat {
          grid-template-columns: min(238px, 31vw) minmax(0, 1fr) !important;
        }
      }`;
    const href = URL.createObjectURL(new Blob([legacyCss], { type: "text/css" }));
    try {
      const doc = frame.contentDocument!;
      const view = frame.contentWindow!;
      const root = doc.documentElement;
      const style = doc.createElement("style");
      style.textContent = controlStyles;
      doc.head.append(style);
      const link = doc.createElement("link");
      link.rel = "stylesheet";
      link.href = `${href}#laolao-classic-shell.css`;
      await new Promise<void>((resolve, reject) => {
        link.addEventListener("load", () => resolve(), { once: true });
        link.addEventListener(
          "error",
          () => reject(new Error("local legacy cascade fixture failed to load")),
          { once: true },
        );
        doc.head.append(link);
      });
      root.setAttribute("data-laolao-classic-shell", "1");
      root.setAttribute("data-laolao-mode", "chat");
      root.setAttribute("data-laolao-workspace-split", "1");
      doc.body.innerHTML = fixture;
      const css = (selector: string) => view.getComputedStyle(doc.querySelector(selector)!);
      const rect = (selector: string) => doc.querySelector(selector)!.getBoundingClientRect();
      const shell = doc.querySelector(".shell")!;
      const sidebar = doc.querySelector(".sidebar")!;
      for (const expanded of [false, true]) {
        shell.classList.toggle("shell--nav-drawer-open", expanded);
        sidebar.classList.toggle("sidebar--collapsed", !expanded);
        shell.classList.toggle("shell--nav-collapsed", !expanded);
        // The old important declaration still wins, but neither content nor
        // header is squeezed into the first track or shifted into the second.
        expect(css(".shell").gridTemplateColumns.split(" ")).toHaveLength(2);
        expect(rect(".topbar").width).toBe(width);
        expect(rect("main.content").x).toBe(0);
        expect(rect(".agent-chat__composer-shell").width).toBe(width === 640 ? 564 : 680);
        expect(css(".shell-nav").position).toBe("absolute");
        expect(css(".shell-nav").visibility).toBe(expanded ? "visible" : "hidden");
        expect(css(".sidebar").display).toBe(expanded ? "flex" : "none");
        expect(css(".shell-nav-backdrop").display).toBe("none");
        const menu = rect(".topbar-nav-toggle");
        expect(
          doc
            .elementFromPoint(menu.x + menu.width / 2, menu.y + menu.height / 2)
            ?.closest(".topbar-nav-toggle"),
        ).toBe(doc.querySelector(".topbar-nav-toggle"));
      }
    } finally {
      URL.revokeObjectURL(href);
      frame.remove();
    }
  });
});
