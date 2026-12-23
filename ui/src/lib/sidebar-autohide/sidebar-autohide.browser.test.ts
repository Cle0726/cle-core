/// <reference types="vite/client" />

import { page } from "@vitest/browser/context";
import { expect, it, vi } from "vitest";
import { createSidebarAutohideController } from "./sidebar-autohide.ts";
import sidebarStyles from "../../styles/sidebar-autohide.css?raw";

it("leaves a real narrow native hamburger operable after a desktop peek or late nav", async () => {
  await page.viewport(1440, 720);
  const style = document.createElement("style");
  style.textContent = sidebarStyles;
  document.head.append(style);
  const shell = document.createElement("main");
  shell.className = "shell shell--chat shell--nav-collapsed";
  shell.innerHTML = `
    <aside class="shell-nav"><div class="sidebar sidebar--collapsed">
      <button type="button" aria-label="展开侧边栏">侧栏</button>
    </div></aside>
    <div class="topbar"><button class="topbar-nav-toggle">菜单</button></div>`;
  document.body.append(shell);
  const sidebar = shell.querySelector<HTMLElement>(".sidebar")!;
  const nativeToggle = vi.fn(() => {
    sidebar.classList.toggle("sidebar--collapsed");
    shell.classList.toggle("shell--nav-collapsed");
  });
  sidebar.querySelector("button")!.addEventListener("click", nativeToggle);
  const hamburger = shell.querySelector<HTMLButtonElement>(".topbar-nav-toggle")!;
  const nativeDrawer = vi.fn();
  hamburger.addEventListener("click", nativeDrawer);
  const controller = createSidebarAutohideController({ doc: document, win: window });
  try {
    controller.reconcile();
    const edge = document.querySelector<HTMLButtonElement>(".pinkie-sidebar-edge")!;
    expect(getComputedStyle(edge).display).not.toBe("none");
    edge.click();
    expect(nativeToggle).toHaveBeenCalledTimes(1);
    expect(edge.getAttribute("aria-expanded")).toBe("true");

    await page.viewport(820, 720);
    await vi.waitFor(() => {
      expect(window.innerWidth).toBe(820);
      expect(getComputedStyle(edge).display).toBe("none");
      expect(edge.getAttribute("aria-expanded")).toBe("false");
      expect(sidebar.inert).toBe(false);
    });
    // Let the previous desktop conceal/collapse duration elapse.
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 350);
    });
    expect(nativeToggle).toHaveBeenCalledTimes(1);
    hamburger.click();
    expect(nativeDrawer).toHaveBeenCalledTimes(1);

    sidebar.remove();
    controller.reconcile();
    hamburger.click();
    expect(nativeDrawer).toHaveBeenCalledTimes(2);
    const late = document.createElement("aside");
    late.className = "sidebar";
    const lateToggle = document.createElement("button");
    lateToggle.setAttribute("aria-label", "折叠侧边栏");
    late.append(lateToggle);
    shell.querySelector(".shell-nav")!.append(late);
    controller.reconcile();
    expect(late.inert).toBe(false);
    expect(document.documentElement.hasAttribute("data-pinkie-sidebar-card")).toBe(false);
    expect(document.querySelectorAll(".pinkie-sidebar-edge")).toHaveLength(1);
  } finally {
    controller.destroy();
    shell.remove();
    style.remove();
    await page.viewport(1280, 720);
  }
});
