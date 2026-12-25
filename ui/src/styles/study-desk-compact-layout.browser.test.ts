/// <reference types="vite/client" />
import { describe, expect, it } from "vitest";
import { page } from "vitest/browser";
import baseStyles from "../styles.css?inline";

const bootStyles = import.meta.glob("./boot/*.css", {
  eager: true,
  query: "?inline",
  import: "default",
}) as Record<string, string>;
const controlStyles = `${baseStyles}\n${Object.keys(bootStyles)
  .toSorted()
  .map((file) => bootStyles[file])
  .join("\n")}`;

function withDesk(
  width: number,
  night: boolean,
  render: (doc: Document, view: Window, desk: HTMLElement) => void,
) {
  const frame = document.createElement("iframe");
  frame.style.cssText = "width:1440px;height:900px;border:0";
  document.body.append(frame);
  try {
    const doc = frame.contentDocument!;
    const view = frame.contentWindow!;
    doc.documentElement.dataset.laolaoMode = "learning";
    doc.documentElement.dataset.themeMode = night ? "dark" : "light";
    const style = doc.createElement("style");
    style.textContent = controlStyles;
    doc.head.append(style);
    const desk = doc.createElement("div");
    desk.id = "pinkie-study-desk";
    desk.className = "pk-ink";
    desk.dataset.theme = night ? "night" : "day";
    desk.style.cssText = `position:relative;width:${width}px;height:800px;overflow:visible`;
    doc.body.append(desk);
    render(doc, view, desk);
  } finally {
    frame.remove();
  }
}

const lessonMarkup = `<section id="pinkie-desk-chat" class="pk-ink pk-study-chat">
<section class="pk-ink pk-tonight pk-tonight--lesson"><button class="pk-tonight-main">今日学习</button><div class="pk-tonight-lesson">
<section class="lesson-bar lesson-bar--shared lesson-bar--narrow lesson-bar--compact"><div class="lesson-bar-title"><i class="lesson-state"></i><strong>换路定律</strong></div>
<div class="lesson-segments"><i class="done"></i><span class="lesson-segment-count">2 / 3</span></div>
<div class="lesson-bar-actions"><button class="lesson-ghost lesson-bar-source" title="讲义出处"><span class="desk-icon">◇</span><span>出处 1</span></button><button class="lesson-secondary lesson-bar-stuck" aria-label="没懂，换个讲法"><span class="desk-icon">◇</span><span>没懂，换个讲法</span></button><button class="lesson-ghost lesson-bar-pause" aria-label="暂停"><span class="desk-icon">◇</span><span>暂停</span></button><button class="lesson-pink"><span>讲完了，去练</span><span class="desk-icon">◇</span></button></div>
</section></div></section></section>`;

const rewardMarkup = `<div class="pk-drill" style="container-type:inline-size;container-name:drill;height:750px;position:relative;width:100%"><section class="pk-done"><div class="pk-done-board"><div class="pk-done-stats"><div class="pk-stick" data-tone="star"><small>星星</small><b>+12</b></div><div class="pk-stick" data-tone="right"><small>正确率</small><b>80%</b></div><div class="pk-stick" data-tone="time"><small>用时</small><b>4:12</b></div></div></div></section></div>`;

describe("Study Desk shared bar and narrow summary", () => {
  it.each([
    [361.25, false],
    [248.9375, false],
    [361.25, true],
    [248.9375, true],
  ] as const)(
    "keeps the shared lesson bar and all controls in the paper (%s, dark=%s)",
    (width, night) => {
      withDesk(width, night, (doc, view, desk) => {
        desk.innerHTML = lessonMarkup;
        const bar = doc.querySelector<HTMLElement>(".lesson-bar")!;
        const paper = doc.querySelector<HTMLElement>("#pinkie-desk-chat")!;
        const { left, right, height } = bar.getBoundingClientRect(),
          bounds = paper.getBoundingClientRect();
        expect(view.getComputedStyle(bar).position).toBe("relative");
        expect(left).toBeGreaterThanOrEqual(bounds.left);
        expect(right).toBeLessThanOrEqual(bounds.right + 1);
        expect(height).toBeLessThanOrEqual(48);
        expect(view.getComputedStyle(doc.querySelector(".pk-tonight-main")!).display).toBe("none");
        for (const control of bar.querySelectorAll("button")) {
          const r = control.getBoundingClientRect();
          expect(r.width).toBeGreaterThanOrEqual(20);
          expect(r.height).toBeGreaterThanOrEqual(26);
          expect(r.left).toBeGreaterThanOrEqual(left);
          expect(r.right).toBeLessThanOrEqual(right + 1);
        }
      });
    },
  );
  it.each([
    [360, false],
    [360, true],
    [1000, false],
    [1000, true],
  ] as const)("keeps reward digits readable and contained (%s, dark=%s)", (width, night) => {
    withDesk(width, night, (doc, view, desk) => {
      desk.innerHTML = rewardMarkup;
      // The retired stylesheet used this narrow 26px rule; it may still be
      // linked after the compiled native stylesheet during migration.
      const legacy = doc.createElement("style");
      legacy.textContent =
        "@container drill (max-width:420px){ #pinkie-study-desk .pk-stick b{font-size:26px} }";
      for (const coexist of [false, true]) {
        if (coexist) {
          doc.head.append(legacy);
        }
        for (const node of doc.querySelectorAll<HTMLElement>(".pk-stick b")) {
          const size = Number.parseFloat(view.getComputedStyle(node).fontSize);
          expect(size).toBe(width === 360 ? 32 : 40);
          expect(node.scrollWidth).toBeLessThanOrEqual(node.clientWidth + 1);
        }
      }
    });
  });
});

describe("Study Desk rail controls", () => {
  it.each(["day", "night"])(
    "retains the original rail foot hover ink in %s without the legacy stylesheet",
    async (theme) => {
      const root = document.documentElement;
      const previous = root.getAttribute("data-theme-mode");
      const style = document.createElement("style");
      style.textContent = controlStyles;
      const desk = document.createElement("div");
      desk.id = "pinkie-study-desk";
      desk.className = "pk-ink";
      desk.dataset.theme = theme;
      desk.style.cssText = "position:fixed;inset:0;width:820px;height:800px;z-index:9999";
      desk.innerHTML =
        '<div class="rail-foot" style="position:absolute;top:60px;left:60px"><button aria-label="切换日间和夜间"><span class="desk-icon">◇</span></button></div>';
      root.setAttribute("data-theme-mode", theme === "night" ? "dark" : "light");
      document.head.append(style);
      document.body.append(desk);
      const button = desk.querySelector("button")!;
      const icon = desk.querySelector(".desk-icon")!;
      const expected = theme === "night" ? "rgb(242, 233, 239)" : "rgb(46, 34, 54)";
      try {
        await page.getByRole("button", { name: "切换日间和夜间" }).hover();
        await expect.poll(() => getComputedStyle(button).color).toBe(expected);
        expect(getComputedStyle(icon).color).toBe(expected);
      } finally {
        desk.remove();
        style.remove();
        if (previous === null) {
          root.removeAttribute("data-theme-mode");
        } else {
          root.setAttribute("data-theme-mode", previous);
        }
      }
    },
  );
});

describe("Study Desk embedded bookshelf background", () => {
  it.each([
    [820, false],
    [820, true],
    [1440, false],
    [1440, true],
  ] as const)("matches the retained desk stylesheet at %dpx (dark=%s)", (width, night) => {
    withDesk(width, night, (doc, view, desk) => {
      doc.documentElement.setAttribute("data-pinkie-study-desk", "");
      desk.innerHTML =
        '<section class="desk-page" data-view="library"><section class="pinkie-library">' +
        '<article class="pinkie-library__card">书架</article></section></section>';
      const library = desk.querySelector<HTMLElement>(".pinkie-library")!;
      const card = desk.querySelector<HTMLElement>(".pinkie-library__card")!;
      const appearance = () => {
        const computed = view.getComputedStyle(library);
        return {
          background: computed.backgroundColor,
          backdrop: computed.backdropFilter,
          border: computed.borderWidth,
          cardBackground: view.getComputedStyle(card).backgroundColor,
        };
      };

      const native = appearance();
      // The product links the v1 sheet after the ink layer. Its night token
      // wins the equal-specificity custom property and its original drawer
      // declaration makes that translucent background authoritative.
      const legacy = doc.createElement("style");
      legacy.textContent = `
        #pinkie-study-desk { --glass-strong: rgba(255,251,249,.8); }
        #pinkie-study-desk[data-theme="night"] { --glass-strong: rgba(32,26,38,.78); }
        #pinkie-study-desk :is(.laolao-learning-notes,.pinkie-library) { background:var(--glass-strong)!important; }
      `;
      doc.head.append(legacy);
      const mixed = appearance();
      expect(mixed.background).toBe(night ? "rgba(32, 26, 38, 0.78)" : "rgb(250, 246, 241)");
      expect(native).toEqual(mixed);
      expect(native.cardBackground).toBe(night ? "rgb(28, 22, 32)" : "rgb(250, 246, 241)");
      expect(native.backdrop).toBe("none");
    });
  });
});
