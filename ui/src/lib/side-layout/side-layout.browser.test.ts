/// <reference types="vite/client" />
import { expect, it } from "vitest";
import { DOM_WATCH_API } from "../dom-watch/dom-watch-boot.ts";
import { startSideLayoutWatcher, type SideLayoutWindow } from "./side-layout.ts";
import baseCss from "../../styles/base.css?raw";
import sideCss from "../../styles/boot/859-side-layout.css?raw";
import chatLayoutCss from "../../styles/chat/layout.css?raw";
import chatSidebarCss from "../../styles/chat/sidebar.css?raw";
import splitCss from "../../styles/chat/split-view.css?raw";
import classicCss from "../../styles/classic-shell.css?raw";

it("removes delayed strays in night sidebar including after nav replacement", async () => {
  const frame = document.createElement("iframe");
  frame.style.cssText = "width:390px;height:720px;border:0";
  document.body.append(frame);
  const doc = frame.contentDocument!;
  const win = frame.contentWindow!;
  doc.documentElement.dataset.pinkieNight = "";
  const watcher = startSideLayoutWatcher({
    document: doc,
    Pinkie: { domWatch: DOM_WATCH_API },
    requestAnimationFrame: win.requestAnimationFrame.bind(win),
    cancelAnimationFrame: win.cancelAnimationFrame.bind(win),
    addEventListener: win.addEventListener.bind(win),
    removeEventListener: win.removeEventListener.bind(win),
  } satisfies SideLayoutWindow);
  try {
    for (const name of ["first", "replacement"]) {
      doc.body.innerHTML = `<aside class="sidebar"><nav class="sidebar-nav">
        <button class="laolao-classic-more stray">${name}</button>
        <div class="nav-section nav-section--more"><button class="nav-section__label">${name}</button></div>
      </nav></aside>`;
      await expect.poll(() => doc.querySelector(".stray"), { timeout: 1500 }).toBeNull();
      const label = doc.querySelector(".nav-section__label")!;
      expect(label.classList.contains("laolao-classic-more")).toBe(true);
    }
  } finally {
    watcher.dispose();
    frame.remove();
  }
});

it.each([
  [1440, false],
  [820, true],
  [390, false],
] as const)(
  "retains the native workbench and header budget without the legacy side-layout sheet (%dpx, night=%s)",
  (width, night) => {
    const frame = document.createElement("iframe");
    frame.style.cssText = `width:${width}px;height:720px;border:0`;
    document.body.append(frame);
    const doc = frame.contentDocument!;
    const win = frame.contentWindow!;
    doc.documentElement.dataset.laolaoClassicShell = "1";
    doc.documentElement.dataset.themeMode = night ? "dark" : "light";
    doc.documentElement.toggleAttribute("data-pinkie-night", night);
    const style = doc.createElement("style");
    style.textContent = [
      baseCss,
      chatSidebarCss,
      chatLayoutCss,
      splitCss,
      classicCss,
      sideCss,
      // Product's retained classic shell may load after the native side-layout.
      'html[data-laolao-classic-shell="1"] .chat-pane__header-leading { min-width: 0; flex: 1; }',
    ].join("\n");
    doc.head.append(style);
    doc.body.innerHTML = `
    <div class="chat-workbench chat-workbench--workspace-collapsed" style="height:560px">
      <section class="chat-workbench__main">
        <header class="chat-pane__header">
          <div class="chat-pane__header-leading"><div class="laolao-classic-breadcrumb">Project title</div></div>
          <div class="laolao-usage" style="display:flex"><span class="laolao-usage__chip" data-usage-key="runtime">1s</span><span class="laolao-usage__chip" data-usage-key="input">100</span><span class="laolao-usage__chip" data-usage-key="output">20</span><span class="laolao-usage__chip" data-usage-key="cacheRead">50</span></div>
        </header>
        <div class="chat-main"><div class="chat-thread"><div class="chat-group"><div class="chat-group-messages"><div class="chat-bubble"><p>${"path/".repeat(90)}</p></div></div></div></div></div>
      </section>
      <aside class="chat-workspace-rail chat-workspace-rail--collapsed">
        <button class="chat-workspace-rail__collapse-toggle">⇆</button>
        <button class="pinkie-rail-quick">☀</button>
      </aside>
    </div>`;
    const el = (selector: string) => doc.querySelector<HTMLElement>(selector)!;
    const computed = (selector: string) => win.getComputedStyle(el(selector));
    try {
      expect(doc.querySelector('link[href*="laolao-side-layout.css"]')).toBeNull();
      expect(computed(".chat-workbench").display).toBe("grid");
      expect(computed(".chat-workbench").gridTemplateColumns.split(" ").at(-1)).toBe("44px");
      expect(computed(".chat-pane__header-leading").minWidth).toBe("112px");
      expect(computed(".chat-workspace-rail__collapse-toggle").display).toBe("none");
      expect(el(".pinkie-rail-quick").getBoundingClientRect().width).toBe(28);
      expect(computed(".chat-bubble p").overflowWrap).toBe("anywhere");
      const rail = el(".chat-workspace-rail");
      const main = el(".chat-workbench__main");
      const container = el(".chat-workbench");
      expect(main.getBoundingClientRect().right).toBeLessThanOrEqual(
        rail.getBoundingClientRect().left,
      );
      const beforeWidth = main.getBoundingClientRect().width;
      rail.classList.remove("chat-workspace-rail--collapsed");
      container.classList.remove("chat-workbench--workspace-collapsed");
      expect(computed(".chat-workspace-rail").position).toBe("absolute");
      expect(main.getBoundingClientRect().width).toBeCloseTo(beforeWidth, 1);
      expect(rail.getBoundingClientRect().right).toBeCloseTo(
        container.getBoundingClientRect().right,
        1,
      );
      expect(computed(".pinkie-rail-quick").display).toBe("none");

      const backing = () => win.getComputedStyle(rail, "::before");
      expect(backing().content).toBe("none");
      container.toggleAttribute("data-detail-open", true);
      if (width <= 1120) {
        expect(backing().content).toBe('""');
        expect(backing().backgroundColor).toBe(night ? "rgb(36, 27, 41)" : "rgb(255, 249, 252)");
        rail.setAttribute("data-laolao-fallback-rail", "1");
        expect(backing().height).toBe("1px");
        rail.removeAttribute("data-laolao-fallback-rail");
        rail.classList.add("chat-workspace-rail--collapsed");
      }
      expect(backing().content).toBe("none");
    } finally {
      frame.remove();
    }
  },
);
