/// <reference types="vite/client" />
import { expect, it } from "vitest";
import native from "../boot/834-tool-stream.css?raw";
import aliases from "./tool-stream.css?raw";

type Palette = {
  idle: string;
  live: string;
  liveInk: string;
};
const day: Palette = {
  idle: "rgba(120, 120, 128, 0.12)",
  live: "rgba(217, 80, 141, 0.12)",
  liveInk: "rgb(193, 70, 127)",
};
const night: Palette = {
  idle: "rgba(255, 255, 255, 0.1)",
  live: "rgba(230, 120, 170, 0.18)",
  liveInk: "rgb(235, 158, 194)",
};

it.each([
  ["light", false, day],
  ["dark", false, night],
  ["light", true, night],
] as const)(
  "matches the retained footer palette and single-owner layout (theme=%s, legacy night=%s)",
  (theme, legacyNight, expected) => {
    const frame = document.createElement("iframe");
    document.body.append(frame);
    try {
      const doc = frame.contentDocument!;
      const win = frame.contentWindow!;
      doc.documentElement.dataset.themeMode = theme;
      doc.documentElement.toggleAttribute("data-pinkie-night", legacyNight);
      const style = doc.createElement("style");
      style.textContent = aliases + "\n" + native;
      doc.head.append(style);
      doc.body.innerHTML = `<section class="chat-activity-group is-open">
        <button class="chat-activity-group__summary" aria-expanded="true"><span class="chat-activity-group__kinds">读取 1</span></button>
        <div class="chat-activity-group__body" style="color:rgb(30,40,50); --accent:rgb(63,143,146)">
          <div id="native" class="chat-tool-stream-footer">共 1 项工具调用 · 读取 1</div>
        </div>
      </section>`;

      const body = doc.querySelector(".chat-activity-group__body")!;
      const nativeFooter = doc.getElementById("native")!;
      const headerCount = doc.querySelector(".chat-activity-group__kinds")!;
      const read = (element: Element) => win.getComputedStyle(element);
      expect(read(nativeFooter).display).not.toBe("none");
      expect(read(headerCount).display).toBe("none");
      const legacyFooter = doc.createElement("div");
      legacyFooter.className = "laolao-tool-stream-footer";
      legacyFooter.textContent = "共 1 项工具调用 · 读取 1";
      body.append(legacyFooter);
      const idle = read(legacyFooter);
      expect(idle.backgroundColor).toBe(expected.idle);
      expect(idle.color).toBe("rgb(30, 40, 50)");
      expect(idle.opacity).toBe("0.75");
      expect(idle.whiteSpace).toBe("nowrap");
      expect(idle.alignSelf).toBe("center");
      expect(idle.margin).toBe("7px 0px 3px");
      expect(idle.padding).toBe("3px 14px");
      expect(read(nativeFooter).display).toBe("none");
      expect(read(headerCount).display).toBe("none");

      // The independently loaded legacy owner toggles this same node on a
      // live run. A mode-specific --accent must not change its brand color.
      legacyFooter.classList.add("laolao-tool-stream-footer--live");
      legacyFooter.textContent = "工具实时输出 · 已完成 1 项 · 读取 1";
      const live = read(legacyFooter);
      expect(live.backgroundColor).toBe(expected.live);
      expect(live.color).toBe(expected.liveInk);
      expect(live.opacity).toBe("1");
      expect(live.whiteSpace).toBe("nowrap");
      legacyFooter.classList.remove("laolao-tool-stream-footer--live");
      expect(read(legacyFooter).backgroundColor).toBe(expected.idle);
      expect(read(legacyFooter).opacity).toBe("0.75");

      legacyFooter.remove();
      expect(read(nativeFooter).display).not.toBe("none");
      expect(read(nativeFooter).backgroundColor).toBe(expected.idle);
      expect(read(nativeFooter).whiteSpace).toBe("nowrap");
      expect(read(nativeFooter).textOverflow).toBe("ellipsis");
    } finally {
      frame.remove();
    }
  },
);
