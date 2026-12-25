/// <reference types="vite/client" />
import { expect, it } from "vitest";
import "../../pages/chat/components/process-thinking-box.ts";
import type { ProcessThinkingBox } from "../../pages/chat/components/process-thinking-box.ts";
import toolStream from "../boot/834-tool-stream.css?raw";
import processCardBoot from "../boot/875-process-card.css?raw";
import processCard from "./process-card.css?raw";
import toolCards from "./tool-cards.css?raw";
import toolRows from "./tool-rows.css?raw";

it.each(["light", "dark"])(
  "preserves the Stage-owned marker after late build classification in %s",
  (theme) => {
    const frame = document.createElement("iframe");
    document.body.append(frame);
    try {
      const doc = frame.contentDocument!;
      doc.documentElement.dataset.themeMode = theme;
      const style = doc.createElement("style");
      style.textContent = [toolCards, toolRows, toolStream].join("\n");
      doc.head.append(style);
      doc.body.innerHTML = `<div class="pinkie-process">
      <button id="control" class="chat-tool-msg-summary" data-tool-kind="build">构建</button>
      <button id="candidate" class="chat-tool-msg-summary" data-tool-kind="exec"><span class="chat-tool-dot" data-kind="exec"></span>构建</button>
      <button id="error" class="chat-tool-msg-summary chat-tool-msg-summary--error" data-tool-kind="build"><span class="chat-tool-dot" data-kind="exec"></span>错误</button>
      <button id="legacy" class="chat-tool-msg-summary" data-tool-kind="build"><span class="chat-tool-dot" data-kind="exec"></span><span class="laolao-tool-dot" data-kind="build"></span>旧标记</button>
    </div><button id="ordinary" class="chat-tool-msg-summary"><span class="chat-tool-dot" data-kind="exec"></span>普通</button>`;
      const win = frame.contentWindow!;
      const el = (selector: string) => doc.querySelector(selector)!;
      const candidate = el("#candidate");
      // The retained Stage writes the final tool kind after Lit's renderer ran.
      candidate.setAttribute("data-tool-kind", "build");
      const marker = (row: Element) => {
        const c = win.getComputedStyle(row, "::before");
        return [c.display, c.backgroundColor, c.width, c.height, c.marginRight, c.boxShadow];
      };
      expect(marker(candidate)).toEqual(marker(el("#control")));
      expect(marker(candidate)[0]).not.toBe("none");
      expect(marker(candidate)[1]).toBe(
        theme === "dark" ? "rgb(255, 143, 191)" : "rgb(216, 63, 131)",
      );
      expect(win.getComputedStyle(el("#candidate .chat-tool-dot")).display).toBe("none");
      expect(marker(el("#error"))[1]).toBe("rgb(229, 72, 77)");
      expect(marker(el("#error"))[0]).not.toBe("none");
      expect(marker(el("#legacy"))[0]).toBe("none");
      expect(win.getComputedStyle(el("#legacy .chat-tool-dot")).display).toBe("none");
      expect(win.getComputedStyle(el("#ordinary .chat-tool-dot")).display).not.toBe("none");
    } finally {
      frame.remove();
    }
  },
);

it.each(["light", "dark"])("uses one expanded count and native overflow styles in %s", (theme) => {
  const frame = document.createElement("iframe");
  document.body.append(frame);
  try {
    const doc = frame.contentDocument!;
    const win = frame.contentWindow!;
    doc.documentElement.dataset.themeMode = theme;
    const style = doc.createElement("style");
    style.textContent = [toolCards, toolRows, toolStream].join("\n");
    doc.head.append(style);
    doc.body.innerHTML = `<div class="chat-activity-group">
      <button class="chat-activity-group__summary"><span class="chat-activity-group__kinds">工具实时输出</span></button>
      <div class="chat-activity-group__body"><div class="chat-tool-stream-footer chat-tool-stream-footer--live">工具实时输出</div></div>
      </div><details class="chat-timeline-overflow"><summary>前面还有 2 步</summary><div class="chat-timeline-overflow__body">内容</div></details>`;
    const el = (selector: string) => doc.querySelector(selector)!;
    const body = el(".chat-activity-group__body");
    const native = el(".chat-tool-stream-footer");
    expect(win.getComputedStyle(native).display).not.toBe("none");
    expect(win.getComputedStyle(el(".chat-activity-group__kinds")).display).toBe("none");
    expect(win.getComputedStyle(native).backgroundColor).toBe(
      theme === "dark" ? "rgba(230, 120, 170, 0.18)" : "rgba(217, 80, 141, 0.12)",
    );
    expect(win.getComputedStyle(el(".chat-timeline-overflow > summary")).fontSize).toBe("11px");
    expect(win.getComputedStyle(el(".chat-timeline-overflow__body")).borderLeftColor).toBe(
      theme === "dark" ? "rgba(230, 120, 170, 0.3)" : "rgba(217, 80, 141, 0.2)",
    );
    const legacy = doc.createElement("div");
    legacy.className = "laolao-tool-stream-footer";
    legacy.textContent = "工具实时输出";
    body.append(legacy);
    expect(win.getComputedStyle(native).display).toBe("none");
    expect(win.getComputedStyle(legacy).display).not.toBe("none");
  } finally {
    frame.remove();
  }
});

it("matches compact live thought geometry and honors explicit motion reduction", async () => {
  const customElement = document.createElement("laolao-process-thinking") as ProcessThinkingBox;
  const style = document.createElement("style");
  style.textContent = [processCard, processCardBoot].join("\n");
  document.head.append(style);
  document.body.append(customElement);
  const root = document.documentElement;
  const previous = root.getAttribute("data-pinkie-reduce-motion");
  root.removeAttribute("data-pinkie-reduce-motion");
  try {
    customElement.episodes = [
      {
        episode: { anchor: 0, legacy: true },
        typing: {
          typed: 20,
          isTyping: true,
          holding: false,
          live: true,
          finishedAt: 0,
          dropTyping: false,
          episodeKey: "fixture#0",
          index: 0,
          visibleText: "正文内容\n".repeat(50),
          label: "正在思考 · 1s",
        },
      },
    ];
    await customElement.updateComplete;
    const box = customElement.querySelector<HTMLElement>(".pinkie-thinking")!;
    const body = box.querySelector<HTMLElement>(".pinkie-thinking__body")!;
    const text = body.querySelector<HTMLElement>(".pinkie-thinking__text")!;
    const head = box.querySelector<HTMLButtonElement>("button")!;
    expect(getComputedStyle(body).maxHeight).toBe("68px");
    expect(getComputedStyle(body).maskImage).not.toBe("none");
    expect(getComputedStyle(box).animationName).toBe("pinkie-process-in");
    expect(getComputedStyle(text, "::after").animationName).toBe("pinkie-caret");
    head.click();
    await customElement.updateComplete;
    expect(getComputedStyle(body).maxHeight).toBe("240px");
    expect(getComputedStyle(body).maskImage).toBe("none");
    root.setAttribute("data-pinkie-reduce-motion", "1");
    expect(getComputedStyle(box).animationName).toBe("none");
    expect(getComputedStyle(text, "::after").animationName).toBe("none");
  } finally {
    if (previous === null) {
      root.removeAttribute("data-pinkie-reduce-motion");
    } else {
      root.setAttribute("data-pinkie-reduce-motion", previous);
    }
    customElement.remove();
    style.remove();
  }
});

it("does not add template indentation to expanded recorded thoughts", async () => {
  const customElement = document.createElement("laolao-process-thinking") as ProcessThinkingBox;
  const style = document.createElement("style");
  style.textContent = [processCard, processCardBoot].join("\n");
  document.head.append(style);
  document.body.append(customElement);
  try {
    customElement.episodes = [
      {
        episode: { anchor: 0, legacy: true },
        typing: {
          typed: 25,
          isTyping: false,
          holding: false,
          live: false,
          finishedAt: 0,
          dropTyping: false,
          episodeKey: "recorded#0",
          index: 0,
          visibleText: "First line\nSecond line\nThird line",
          label: "思考了 1 秒",
        },
      },
    ];
    await customElement.updateComplete;
    customElement.querySelector<HTMLButtonElement>("button")!.click();
    await customElement.updateComplete;
    const body = customElement.querySelector<HTMLElement>(".pinkie-thinking__body")!;
    const text = body.querySelector<HTMLElement>(".pinkie-thinking__text")!;
    const bounds = body.getBoundingClientRect();
    const textBounds = text.getBoundingClientRect();
    expect(textBounds.top).toBe(bounds.top);
    expect(textBounds.height).toBe(bounds.height);
    expect(text.textContent).toBe("First line\nSecond line\nThird line");
  } finally {
    customElement.remove();
    style.remove();
  }
});

it("retains the day process summary ink when the legacy process stylesheet is retired", () => {
  const frame = document.createElement("iframe");
  document.body.append(frame);
  try {
    const doc = frame.contentDocument!;
    const win = frame.contentWindow!;
    doc.documentElement.dataset.laolaoMode = "project";
    doc.documentElement.dataset.themeMode = "light";
    doc.documentElement.style.setProperty("--cle-ink", "#1d181b");
    doc.documentElement.style.setProperty("--cle-mute", "#62646e");
    const style = doc.createElement("style");
    style.textContent = processCard;
    doc.head.append(style);
    doc.body.innerHTML =
      '<details class="pinkie-process"><summary class="pinkie-process__summary"><span class="pinkie-process__title">工作过程</span><span class="pinkie-process__meta">2 个步骤</span></summary></details>';
    expect(win.getComputedStyle(doc.querySelector(".pinkie-process__title")!).color).toBe(
      "rgb(98, 50, 71)",
    );
    expect(win.getComputedStyle(doc.querySelector(".pinkie-process__meta")!).color).toBe(
      "rgb(163, 107, 130)",
    );
  } finally {
    frame.remove();
  }
});
