/// <reference types="vite/client" />

import { describe, expect, it } from "vitest";
import baseStyles from "../styles.css?inline";
import metreSkin from "./skin-metre.css?inline";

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

const chat = `<openclaw-chat-page><div class="chat-split-view__drop-container">
  <openclaw-chat-pane><div class="chat-thread">Chat restored</div></openclaw-chat-pane>
</div></openclaw-chat-page>`;
const fixture = `<div class="shell shell--chat">
  <nav class="shell-nav"><aside class="sidebar"></aside></nav>
  <div class="topbar"><button class="topbar-nav-toggle">Menu</button></div>
  <main class="content"><openclaw-router-outlet><div>Settings</div></openclaw-router-outlet></main>
  <div class="shell-nav-backdrop"></div>
</div>`;

function mount(width: number, mode = "metre") {
  const frame = document.createElement("iframe");
  frame.style.cssText = `width:${width}px;height:550px;border:0`;
  document.body.append(frame);
  const doc = frame.contentDocument!;
  const win = frame.contentWindow!;
  const root = doc.documentElement;
  root.dataset.laolaoClassicShell = "1";
  root.dataset.laolaoMode = mode;
  root.dataset.themeMode = "dark";
  root.setAttribute("data-pinkie-night", "");
  root.setAttribute("data-pinkie-reduce-motion", "");
  const style = doc.createElement("style");
  style.textContent = controlStyles + metreSkin;
  doc.head.append(style);
  doc.body.innerHTML = fixture;
  const shell = doc.querySelector(".shell")!;
  const main = doc.querySelector("main.content")!;
  const outlet = doc.querySelector("openclaw-router-outlet")!;
  // Match the route's return to chat: same shell, new pane in the router outlet.
  main.classList.add("content--chat");
  outlet.innerHTML = chat;
  const pane = doc.querySelector("openclaw-chat-pane")!;
  return {
    frame,
    doc,
    win,
    root,
    shell,
    main,
    pane,
    css: (selector: string) => win.getComputedStyle(doc.querySelector(selector)!),
  };
}

describe("classic mobile grid after legacy classic-shell CSS retirement", () => {
  it.each([620, 850, 851, 1100])(
    "keeps the restored night Metre chat in the full drawer-free track at %ipx",
    (width) => {
      const { frame, shell, main, pane, css } = mount(width);
      try {
        // The original #1300 failure was a visible, non-hidden pane with zero
        // width after returning from Settings, not a route or focus failure.
        expect(main.getBoundingClientRect().width).toBeGreaterThan(width - 60);
        expect(pane.getBoundingClientRect().width).toBeGreaterThan(width - 100);
        const columns = css(".shell").gridTemplateColumns.split(" ");
        expect(columns).toEqual(["0px", `${width}px`]);
        expect(css(".shell").gridTemplateAreas).toBe('"nav topbar" "nav content"');
        expect(css(".shell-nav").position).toBe("fixed");
        expect(pane.getBoundingClientRect().right).toBeLessThanOrEqual(
          shell.getBoundingClientRect().right,
        );
      } finally {
        frame.remove();
      }
    },
  );

  it("keeps a native desktop Metre sidebar track rather than treating it as a drawer", () => {
    const { frame, main, pane, css } = mount(1101);
    try {
      const columns = css(".shell").gridTemplateColumns.split(" ");
      expect(columns).toHaveLength(2);
      expect(Number.parseFloat(columns[0])).toBeGreaterThan(0);
      expect(css(".shell").gridTemplateAreas).toBe('"nav topbar" "nav content"');
      expect(main.getBoundingClientRect().x).toBeGreaterThan(0);
      expect(pane.getBoundingClientRect().width).toBeGreaterThan(600);
    } finally {
      frame.remove();
    }
  });

  it.each(["data-laolao-plain-composer", "data-r2-off"])(
    "does not acquire the drawer-only track when %s opts out",
    (attribute) => {
      const { frame, root, main, pane, css } = mount(620);
      try {
        root.setAttribute(attribute, "");
        const columns = css(".shell").gridTemplateColumns.split(" ");
        expect(columns).toHaveLength(2);
        expect(Number.parseFloat(columns[0])).toBeGreaterThan(0);
        expect(css(".shell").gridTemplateAreas).toBe('"nav topbar" "nav content"');
        expect(main.getBoundingClientRect().x).toBeGreaterThan(0);
        expect(pane.getBoundingClientRect().width).toBeGreaterThan(0);
      } finally {
        frame.remove();
      }
    },
  );

  it("keeps the retained classic stylesheet's two drawer tracks and area guard coherent", async () => {
    const { frame, doc, main, pane, css } = mount(620);
    // The existing Product rule has this priority. Load just the relevant
    // declaration as a local stylesheet so the real native owner guard and
    // legacy-specific area rule run, not a mocked class or a second owner.
    const legacy = doc.createElement("link");
    const cssText = `html[data-laolao-classic-shell="1"]:not([data-laolao-plain-composer]):not([data-r2-off]):not([data-laolao-workspace-split="1"]):not([data-laolao-workspace-dock="1"]):not([data-laolao-browser-workspace="1"]) body .shell.shell--chat { grid-template-columns: 0 minmax(0, 1fr) !important; }`;
    const href = URL.createObjectURL(new Blob([cssText], { type: "text/css" }));
    try {
      legacy.rel = "stylesheet";
      legacy.href = `${href}#laolao-classic-shell.css`;
      await new Promise<void>((resolve, reject) => {
        legacy.addEventListener("load", () => resolve(), { once: true });
        legacy.addEventListener(
          "error",
          () => reject(new Error("local legacy fixture failed to load")),
          { once: true },
        );
        doc.head.append(legacy);
      });
      expect(css(".shell").gridTemplateColumns).toBe("0px 620px");
      expect(css(".shell").gridTemplateAreas).toBe('"nav topbar" "nav content"');
      expect(main.getBoundingClientRect().width).toBeGreaterThan(560);
      expect(pane.getBoundingClientRect().width).toBeGreaterThan(520);
    } finally {
      frame.remove();
      URL.revokeObjectURL(href);
    }
  });

  it.each([
    "data-laolao-workspace-split",
    "data-laolao-workspace-dock",
    "data-laolao-browser-workspace",
  ])("leaves its own one-column workspace layout in charge (%s)", (attribute) => {
    const { frame, root, main, pane, css } = mount(620);
    try {
      root.setAttribute(attribute, "1");
      expect(css(".shell").gridTemplateColumns.split(" ")).toHaveLength(1);
      expect(css(".shell").gridTemplateAreas).toBe('"topbar" "content"');
      expect(main.getBoundingClientRect().width).toBeGreaterThan(560);
      expect(pane.getBoundingClientRect().width).toBeGreaterThan(500);
    } finally {
      frame.remove();
    }
  });
});
