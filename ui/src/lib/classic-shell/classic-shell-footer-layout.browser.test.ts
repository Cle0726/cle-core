import { afterEach, expect, it } from "vitest";
import { page } from "vitest/browser";
import { createClassicShellFooter } from "./classic-shell-footer.ts";
import css from "../../styles/classic-shell.css?raw";

let cleanup: (() => void) | undefined;
afterEach(() => cleanup?.());

it.each([
  [1440, "light"],
  [820, "dark"],
] as const)(
  "folds inline display:contents tooltips and opens the menu at %i/%s",
  async (width, theme) => {
    await page.viewport(width, 800);
    const style = document.createElement("style");
    style.textContent = css;
    document.head.append(style);
    const root = document.documentElement;
    const previousFlag = root.getAttribute("data-laolao-classic-shell");
    const previousTheme = root.getAttribute("data-theme-mode");
    root.setAttribute("data-theme-mode", theme);
    root.setAttribute("data-laolao-classic-shell", "1");
    const fixture = document.createElement("div");
    fixture.style.cssText = "position:fixed;bottom:0;left:0;width:258px";
    fixture.innerHTML = `<aside class="sidebar"><footer class="sidebar-shell__footer"><div class="sidebar-footer-bar">
    <openclaw-tooltip style="display:contents"><a aria-label="文档" href="https://docs.openclaw.ai">Docs</a></openclaw-tooltip>
    <button aria-label="设置">Settings</button>
    </div></footer></aside>`;
    document.body.append(fixture);
    const footer = createClassicShellFooter({ win: window, doc: document });
    cleanup = () => {
      footer.dispose();
      fixture.remove();
      style.remove();
      if (previousTheme === null) {
        root.removeAttribute("data-theme-mode");
      } else {
        root.setAttribute("data-theme-mode", previousTheme);
      }
      if (previousFlag === null) {
        root.removeAttribute("data-laolao-classic-shell");
      } else {
        root.setAttribute("data-laolao-classic-shell", previousFlag);
      }
    };
    footer.ensureFooterMenu("chat");
    const docs = fixture.querySelector<HTMLElement>('a[aria-label="文档"]')!;
    const settings = fixture.querySelector<HTMLElement>('button[aria-label="设置"]')!;
    expect(docs.getClientRects()).toHaveLength(0);
    expect(settings.getClientRects().length).toBeGreaterThan(0);
    await page.getByRole("button", { name: "更多工具", exact: true }).click();
    expect(
      document.querySelector(".laolao-footer-overflow [data-action=docs]")?.getClientRects().length,
    ).toBeGreaterThan(0);
    const menu = document.querySelector<HTMLElement>(".laolao-footer-overflow")!;
    expect(menu.getBoundingClientRect().top).toBeGreaterThanOrEqual(0);
    expect(menu.getBoundingClientRect().right).toBeLessThanOrEqual(width);
  },
);
