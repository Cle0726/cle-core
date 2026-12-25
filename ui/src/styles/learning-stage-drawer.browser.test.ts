/// <reference types="vite/client" />
import { expect, it } from "vitest";
import baseStyles from "../styles.css?inline";
import stageStyles from "./learning-stage.css?inline";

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

it.each([1440, 820, 390])(
  "preserves visible notebook drawer and scroll/layout contracts at %ipx",
  (width) => {
    const frame = document.createElement("iframe");
    frame.style.cssText = `width:${width}px;height:600px;border:0`;
    document.body.append(frame);
    try {
      const doc = frame.contentDocument!;
      const win = frame.contentWindow!;
      const root = doc.documentElement;
      root.dataset.laolaoMode = "learning";
      const style = doc.createElement("style");
      style.textContent =
        controlStyles + "\nsection.laolao-learning-notes { transition: none; animation: none; }";
      doc.head.append(style);
      doc.body.innerHTML = `<section class="laolao-learning-notes is-open">
      <header class="laolao-learning-notes__header"><strong class="laolao-learning-notes__title">笔记</strong><button>×</button></header>
      <div class="laolao-learning-notes__content"><div class="laolao-learning-notes__top-actions"><button class="laolao-learning-button">整理</button><details class="laolao-learning-notes__tools"><summary>工具</summary><div class="laolao-learning-notes__tools-panel">工具</div></details></div>
      <div class="laolao-learning-notes__search-row"><input class="laolao-learning-notes__search" placeholder="搜索笔记"><button class="laolao-learning-notes__merged">已归并</button></div>
      <div class="laolao-learning-notes__list">${Array.from({ length: 20 }, (_, i) => `<article class="laolao-learning-note"><h3>笔记 ${i}</h3><p>内容</p><p class="laolao-learning-note__supplement">补充内容</p></article>`).join("")}</div>
      <div class="laolao-learning-notes__manuscript" hidden><article class="laolao-learning-manuscript">手稿</article></div></div>
    </section>`;
      const select = <T extends Element = HTMLElement>(selector: string) =>
        doc.querySelector<T>(selector)!;
      const drawer = select(".laolao-learning-notes");
      for (const night of [false, true]) {
        root.dataset.themeMode = night ? "dark" : "light";
        root.toggleAttribute("data-pinkie-night", night);
        const drawerCss = win.getComputedStyle(drawer);
        const rect = drawer.getBoundingClientRect();
        expect(drawerCss.position).toBe("fixed");
        expect(drawerCss.display).toBe("flex");
        expect(drawerCss.opacity).toBe("1");
        const inset = width <= 520 ? 6 : 12;
        expect(rect.right).toBe(width - inset);
        expect(rect.top).toBe(inset);
        expect(rect.bottom).toBe(600 - inset);
        expect(rect.width).toBe(width <= 520 ? width - 12 : 452);
        const content = select(".laolao-learning-notes__content");
        expect(win.getComputedStyle(content).overflowY).toBe("auto");
        expect(content.scrollHeight).toBeGreaterThan(content.clientHeight);
        expect(win.getComputedStyle(select(".laolao-learning-notes__header")).minHeight).toBe(
          "62px",
        );
        expect(win.getComputedStyle(select(".laolao-learning-note")).backgroundColor).toBe(
          night ? "rgb(39, 36, 33)" : "rgb(255, 254, 250)",
        );
        const supplement = select(".laolao-learning-note__supplement");
        expect(win.getComputedStyle(supplement).color).toBe(
          night ? "rgb(201, 195, 183)" : "rgb(102, 116, 95)",
        );
        expect(win.getComputedStyle(supplement).fontSize).toBe("11px");
        const search = select(".laolao-learning-notes__search");
        expect(search.getBoundingClientRect().right).toBeLessThan(rect.right);
        expect(win.getComputedStyle(select(".laolao-learning-notes__manuscript")).display).toBe(
          "none",
        );
        drawer.classList.remove("is-open");
        expect(win.getComputedStyle(drawer).pointerEvents).toBe("none");
        expect(win.getComputedStyle(drawer).opacity).toBe("0");
        drawer.classList.add("is-open");
      }
    } finally {
      frame.remove();
    }
  },
);

it.each([1280, 820, 390])(
  "keeps the visible quiz submit control clear of the composer companion at %ipx",
  (width) => {
    const frame = document.createElement("iframe");
    frame.style.cssText = `width:${width}px;height:700px;border:0`;
    document.body.append(frame);
    try {
      const doc = frame.contentDocument!;
      const root = doc.documentElement;
      root.dataset.laolaoMode = "learning";
      root.dataset.themeMode = "light";
      root.setAttribute("data-pinkie-reduce-motion", "");
      const style = doc.createElement("style");
      style.textContent =
        controlStyles +
        "\nbody{margin:0}.fixture{position:relative;margin:80px auto;width:min(90%,900px)} .agent-chat__composer-shell{position:relative;height:70px} .pinkie-buddy__figure{animation:none}";
      doc.head.append(style);
      doc.body.innerHTML = `<div class="fixture"><section class="laolao-learning-stage has-no-art"><div class="laolao-learning-stage__body"><h3 class="laolao-learning-stage__question">这道题的答案是什么？</h3><textarea class="laolao-learning-stage__answer" placeholder="把答案填在这里…"></textarea><div class="laolao-learning-stage__actions"><fieldset class="laolao-learning-stage__confidence-row"><legend>这题有多大把握？（可选）</legend><button class="laolao-learning-stage__confidence">有点把握</button></fieldset><button class="laolao-learning-button laolao-learning-button--primary">提交答案</button></div></div></section><div class="agent-chat__composer-shell"><div class="pinkie-buddy"><div class="pinkie-buddy__figure" title="挂件占位"></div></div></div></div>`;
      const stage = doc.querySelector<HTMLElement>(".laolao-learning-stage")!;
      const submit = doc.querySelector<HTMLButtonElement>(".laolao-learning-button--primary")!;
      const buddy = doc.querySelector<HTMLElement>(".pinkie-buddy__figure")!;
      // With app motion reduced, keep the settled arrival layer without playing
      // the entrance. Its stacking context affects both text and buddy paint.
      const stageCss = frame.contentWindow!.getComputedStyle(stage);
      expect(stageCss.animationName).toBe("laolao-learning-arrive");
      expect(stageCss.animationDuration).toBe("0s");
      expect(stageCss.animationFillMode).toBe("both");
      expect(stageCss.opacity).toBe("1");
      expect(frame.contentWindow!.getComputedStyle(submit).transitionProperty).toBe(
        "background-color, border-color, color",
      );
      const stageRect = stage.getBoundingClientRect();
      const submitRect = submit.getBoundingClientRect();
      const buddyRect = buddy.getBoundingClientRect();
      expect(stageRect.width).toBeGreaterThan(0);
      expect(stageRect.height).toBeGreaterThan(0);
      expect(submitRect.width).toBeGreaterThan(0);
      expect(buddyRect.width).toBeGreaterThan(0);
      expect(submitRect.left).toBeGreaterThanOrEqual(stageRect.left);
      expect(submitRect.right).toBeLessThanOrEqual(stageRect.right);
      expect(submitRect.bottom).toBeLessThanOrEqual(stageRect.bottom);
      const overlap =
        submitRect.left < buddyRect.right &&
        buddyRect.left < submitRect.right &&
        submitRect.top < buddyRect.bottom &&
        buddyRect.top < submitRect.bottom;
      expect(
        overlap,
        JSON.stringify({ stage: stageRect, submit: submitRect, buddy: buddyRect }),
      ).toBe(false);
    } finally {
      frame.remove();
    }
  },
);

it("keeps the standalone quiz action reserve independent of the native composer width", () => {
  const frame = document.createElement("iframe");
  frame.style.cssText = "width:1280px;height:700px;border:0";
  document.body.append(frame);
  try {
    const doc = frame.contentDocument!;
    doc.documentElement.setAttribute("data-pinkie-reduce-motion", "");
    const style = doc.createElement("style");
    style.textContent = stageStyles + "\nbody{margin:0}main{width:900px;margin:auto}";
    doc.head.append(style);
    doc.body.innerHTML = `<main>
      <section class="laolao-learning-stage has-no-art">
        <div class="laolao-learning-stage__body"><div class="laolao-learning-stage__actions">
          <button class="laolao-learning-button laolao-learning-button--primary">提交答案</button>
        </div></div>
      </section>
      <div class="agent-chat__composer-shell"><div class="pinkie-buddy"></div></div>
    </main>`;
    const actions = doc.querySelector<HTMLElement>(".laolao-learning-stage__actions")!;
    const submit = actions.querySelector("button")!;
    // Standalone hosts render a full-width composer, not Control UI's centered 48rem shell.
    expect(frame.contentWindow!.getComputedStyle(actions).paddingRight).toBe("184px");
    expect(actions.getBoundingClientRect().right - submit.getBoundingClientRect().right).toBe(184);
  } finally {
    frame.remove();
  }
});
