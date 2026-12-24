/// <reference types="vite/client" />
import { expect, it } from "vitest";
import toolStream from "../boot/834-tool-stream.css?raw";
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
