import { expect, it } from "vitest";
import { DOM_WATCH_API } from "../dom-watch/dom-watch-boot.ts";
import { startSideLayoutWatcher, type SideLayoutWindow } from "./side-layout.ts";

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
