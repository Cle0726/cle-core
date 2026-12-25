/// <reference types="vite/client" />
import { expect, it } from "vitest";
import stage from "../cle-stage.css?raw";
import skinNight from "../skin-night.css?raw";
import process from "./process-card.css?raw";
import text from "./text.css?raw";
import toolRows from "./tool-rows.css?raw";

it.each(["light", "dark"])(
  "preserves the old standalone process fallback while Stage still owns actual thread rows (%s)",
  (theme) => {
    const frame = document.createElement("iframe");
    frame.style.cssText = "width:1280px;height:800px;border:0";
    document.body.append(frame);
    try {
      const doc = frame.contentDocument!;
      const win = frame.contentWindow!;
      doc.documentElement.dataset.laolaoMode = "project";
      doc.documentElement.dataset.themeMode = theme;
      if (theme === "dark") {
        doc.documentElement.dataset.pinkieNight = "";
      }
      const style = doc.createElement("style");
      style.textContent = [text, process, toolRows, stage, skinNight].join("\n");
      doc.head.append(style);
      const card = `<details open class="pinkie-process"><summary class="pinkie-process__summary">工作过程</summary><div class="pinkie-process__rows"><div class="pinkie-thinking is-open"><div class="pinkie-thinking__head">思考了 1 秒</div><div class="pinkie-thinking__body">实际思考记录</div></div></div></details>`;
      doc.body.innerHTML = `<div class="chat-group assistant"><div class="chat-group-messages"><div class="chat-bubble"><div class="chat-thinking">Duplicate reasoning</div><div class="chat-text">回复内容</div></div></div></div>
        <div class="chat-group chat-group--process standalone"><div class="chat-group-messages">${card}</div></div>
        <div class="chat-thread-inner"><div class="chat-group chat-group--process"><div class="chat-group-messages">${card}</div></div></div>
        <div class="chat-thinking outside-chat">Independent reasoning</div>`;
      const css = (selector: string) => win.getComputedStyle(doc.querySelector(selector)!);
      expect(css(".chat-group .chat-thinking").display).toBe("none");
      expect(css(".outside-chat").display).not.toBe("none");
      expect(css(".standalone .pinkie-thinking").display).not.toBe("none");
      expect(css(".standalone .pinkie-process__summary").userSelect).toBe("none");
      expect(css(".chat-thread-inner .pinkie-process__summary").userSelect).toBe("none");
      expect(css(".standalone .pinkie-thinking__body").userSelect).not.toBe("none");
      const fallback = css(".standalone .pinkie-process");
      expect(fallback.borderTopWidth).toBe("1px");
      expect(fallback.borderRadius).toBe("18px");
      expect(fallback.backgroundImage).toBe(
        theme === "dark"
          ? "linear-gradient(160deg, rgba(40, 30, 46, 0.88), rgba(31, 24, 36, 0.8))"
          : "linear-gradient(135deg, rgba(255, 253, 254, 0.74), rgba(255, 247, 251, 0.52))",
      );
      expect(fallback.boxShadow).not.toBe("none");
      const staged = css(".chat-thread-inner .pinkie-process");
      expect(staged.backgroundImage).toBe("none");
      expect(staged.borderTopWidth).toBe("0px");
      expect(staged.borderRadius).toBe("0px");
      expect(staged.boxShadow).toBe("none");
      // An isolated unbranded Control UI consumer did not opt into the Product
      // process presentation; preserve its ordinary Reasoning box.
      delete doc.documentElement.dataset.laolaoMode;
      expect(css(".chat-group .chat-thinking").display).not.toBe("none");
      expect(css(".standalone .pinkie-process__summary").userSelect).not.toBe("none");
    } finally {
      frame.remove();
    }
  },
);
