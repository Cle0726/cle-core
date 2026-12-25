import { afterEach, expect, it } from "vitest";
import { page } from "vitest/browser";
import artifacts from "./artifacts.css?inline";

const cleanup: HTMLElement[] = [];
afterEach(() => {
  for (const item of cleanup.splice(0)) {
    item.remove();
  }
});
it.each([390, 820])(
  "keeps shortcut dialog width and grid after host modal styles at %dpx",
  async (width) => {
    await page.viewport(width, 800);
    const style = document.createElement("style");
    style.textContent =
      artifacts +
      `\n.laolao-modal {width:min(360px,calc(100vw - 48px));position:relative;overflow:hidden;padding:21px;border-radius:22px;border:1px solid #fff;}`;
    document.head.append(style);
    const sheet = document.createElement("div");
    sheet.className = "laolao-modal pinkie-tools-modal pinkie-shortcuts";
    sheet.innerHTML =
      '<div class="pinkie-shortcuts__grid">' +
      '<section><dl><div class="pinkie-shortcuts__row"><dt>下一个会话</dt><dd>Ctrl+Tab / Ctrl+Shift+Tab</dd></div></dl></section>'.repeat(
        3,
      ) +
      "</div>";
    document.body.append(sheet);
    cleanup.push(style, sheet);
    expect(sheet.getBoundingClientRect().width).toBe(Math.min(760, width - 32));
    expect(getComputedStyle(sheet).overflow).toBe("auto");
    const grid = sheet.querySelector<HTMLElement>(".pinkie-shortcuts__grid")!;
    expect(getComputedStyle(grid).gridTemplateColumns.split(" ").length).toBe(
      width === 390 ? 1 : 2,
    );
    expect(grid.scrollWidth).toBeLessThanOrEqual(grid.clientWidth);
  },
);
