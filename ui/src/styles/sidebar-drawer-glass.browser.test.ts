/// <reference types="vite/client" />
import { expect, it } from "vitest";
import glass from "./boot/990-glass.css?raw";
import sidebar from "./sidebar-surface.css?raw";

it.each(["light", "dark"] as const)(
  "uses solid glass only in the narrow open sidebar (%s)",
  (theme) => {
    const frame = document.createElement("iframe");
    frame.style.cssText = "width:820px;height:800px;border:0";
    document.body.append(frame);
    try {
      const doc = frame.contentDocument!;
      const win = frame.contentWindow!;
      doc.documentElement.dataset.themeMode = theme;
      doc.documentElement.dataset.laolaoMode = "chat";
      const sheet = doc.createElement("style");
      sheet.textContent = sidebar + "\n" + glass;
      doc.head.append(sheet);
      doc.body.innerHTML =
        '<div class="shell shell--nav-drawer-open"><nav class="shell-nav"><openclaw-app-sidebar><aside class="sidebar"></aside></openclaw-app-sidebar></nav></div>';
      const aside = doc.querySelector("aside")!;
      const computed = () => win.getComputedStyle(aside).backgroundColor;
      const solid = theme === "light" ? "rgb(255, 255, 255)" : "rgb(43, 35, 41)";
      const translucent =
        theme === "light" ? "rgba(255, 255, 255, 0.58)" : "rgba(43, 35, 41, 0.62)";
      expect(computed()).toBe(solid);
      doc.querySelector(".shell")!.classList.remove("shell--nav-drawer-open");
      expect(computed()).toBe(translucent);
      doc.querySelector(".shell")!.classList.add("shell--nav-drawer-open");
      frame.style.width = "1440px";
      expect(computed()).toBe(translucent);
    } finally {
      frame.remove();
    }
  },
);
