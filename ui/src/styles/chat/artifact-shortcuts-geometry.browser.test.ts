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

it.each([420, 480, 550])("keeps exact wrapped artifact filters at %dpx", async (width) => {
  await page.viewport(width, 800);
  const style = document.createElement("style");
  style.textContent = artifacts;
  const filters = document.createElement("div");
  filters.className = "pinkie-art-filters";
  filters.innerHTML =
    '<div class="pinkie-art-kinds">' +
    ["全部", "网页", "图片", "文档", "幻灯片", "表格", "视频", "音频"]
      .map((label) => `<button class="pinkie-art-chip">${label}</button>`)
      .join("") +
    '</div><button class="pinkie-art-chip pinkie-art-chip--scope">全部模式</button>';
  document.head.append(style);
  document.body.append(filters);
  cleanup.push(filters, style);
  expect(getComputedStyle(filters).rowGap).toBe("8px");
  expect(getComputedStyle(filters).columnGap).toBe("12px");
  expect(filters.scrollWidth).toBeLessThanOrEqual(filters.clientWidth);
});

it.each(["day", "night"])(
  "keeps every extended viewer action inside the 820px %s dialog",
  async (theme) => {
    await page.viewport(820, 800);
    const night = document.documentElement.hasAttribute("data-pinkie-night");
    document.documentElement.toggleAttribute("data-pinkie-night", theme === "night");
    const style = document.createElement("style");
    style.textContent = artifacts;
    const mask = document.createElement("div");
    mask.className = "pinkie-art-viewer";
    mask.innerHTML = `<section class="pinkie-art-view"><header class="pinkie-art-view__head">
    <strong class="pinkie-art-view__title">合成文档</strong><div class="pinkie-art-versions">版本 2 / 2 <button>‹</button><button>›</button><button class="pinkie-art-restore">恢复这个版本</button></div>
    <div class="pinkie-art-view__actions pinkie-art-view__actions--extended">${["打开", "在文件夹中显示", "下载这个版本", "重命名", "回到来源会话", "从作品库移除"].map((label) => `<button class="pinkie-art-btn">${label}</button>`).join("")}<button class="pinkie-art-close">×</button></div>
    </header></section>`;
    document.head.append(style);
    document.body.append(mask);
    cleanup.push(style, mask);
    try {
      const bounds = mask.querySelector(".pinkie-art-view")!.getBoundingClientRect();
      for (const action of mask.querySelectorAll(".pinkie-art-view__actions button")) {
        const rect = action.getBoundingClientRect();
        expect(rect.left).toBeGreaterThanOrEqual(bounds.left);
        expect(rect.right).toBeLessThanOrEqual(bounds.right);
        expect(
          action.contains(
            document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2),
          ),
        ).toBe(true);
      }
    } finally {
      document.documentElement.toggleAttribute("data-pinkie-night", night);
    }
  },
);

it.each([false, true])(
  "keeps artifact confirmation above the viewer with retained sidebar loaded later=%s",
  async (sidebarLater) => {
    await page.viewport(820, 800);
    const native = document.createElement("style");
    native.textContent = artifacts;
    // Product's retained laolao-sidebar.css confirmation-mask rule.
    const sidebar = document.createElement("style");
    sidebar.textContent = `
      .laolao-modal-mask {
        position: fixed;
        inset: 0;
        z-index: 99998;
        display: flex;
        align-items: center;
        justify-content: center;
        background: rgba(91, 50, 73, 0.16);
      }
    `;
    document.head.append(...(sidebarLater ? [native, sidebar] : [sidebar, native]));
    const viewer = document.createElement("div");
    viewer.className = "pinkie-art-viewer";
    const ordinary = document.createElement("div");
    ordinary.className = "laolao-modal-mask";
    const mask = document.createElement("div");
    mask.className = "laolao-modal-mask pinkie-tools-mask pinkie-art-confirm";
    mask.innerHTML =
      '<section class="laolao-modal"><button class="laolao-modal__button--primary">确认</button></section>';
    document.body.append(ordinary, viewer, mask);
    cleanup.push(native, sidebar, ordinary, viewer, mask);

    expect(getComputedStyle(viewer).zIndex).toBe("2147481000");
    expect(getComputedStyle(ordinary).zIndex).toBe("99998");
    expect(getComputedStyle(mask).zIndex).toBe("2147482500");
    expect(document.elementFromPoint(10, 10)).toBe(mask);
    const button = mask.querySelector("button")!;
    const rect = button.getBoundingClientRect();
    expect(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)).toBe(
      button,
    );
  },
);
