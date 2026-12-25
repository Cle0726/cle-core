/// <reference types="vite/client" />
import { expect, it } from "vitest";
import streamBoot from "../boot/834-tool-stream.css?raw";
import pill from "../boot/875-process-card.css?raw";
import process from "./process-card.css?raw";
import run from "./run-status.css?raw";
import stream from "./tool-stream.css?raw";

it.each(["light", "dark"])(
  "keeps fallback active run, stopped capsule and tool row chrome in %s",
  (theme) => {
    const frame = document.createElement("iframe");
    frame.style.cssText = "width:390px;height:600px;border:0";
    document.body.append(frame);
    try {
      const doc = frame.contentDocument!;
      const win = frame.contentWindow!;
      doc.documentElement.dataset.themeMode = theme;
      doc.documentElement.style.cssText = "--accent:#3f8f92;--muted:#ccc";
      const style = doc.createElement("style");
      style.textContent = [
        ".chat-activity-group__summary, .chat-tool-msg-summary { animation: generic-entrance 0.4s ease backwards; }",
        run.replace(/^@import[^;]+;/gm, ""),
        process,
        stream,
        streamBoot,
        pill,
      ].join("\n");
      doc.head.append(style);
      doc.body.innerHTML = `<section class="pk-run is-shown is-open" data-tone="run" data-layout="dot"><button class="pk-run__dot">dot</button><div class="pk-run__body">body</div></section>
      <div class="pinkie-process__status"><div class="pinkie-status" data-state="oops">stop</div></div>
      <div class="chat-activity-group"><button class="chat-activity-group__summary">summary</button><div class="chat-activity-group__body">
      <button class="chat-tool-msg-summary laolao-tool-active"><span class="laolao-tool-dot" data-kind="search"></span><span class="laolao-tool-live-badge">进行中</span></button>
      <button class="chat-tool-msg-summary"><span class="chat-tool-dot" data-kind="search"></span><span class="chat-tool-live-badge">进行中</span></button></div></div>`;
      const css = (selector: string) => win.getComputedStyle(doc.querySelector(selector)!);
      for (const sel of [".pk-run", ".pk-run__dot", ".pk-run__body"]) {
        expect(css(sel).color, sel).toBe(
          theme === "dark" ? "rgb(168, 149, 159)" : "rgb(128, 82, 105)",
        );
      }
      // A native container uses the same root's ink, independently of the legacy bar.
      doc.body.insertAdjacentHTML(
        "beforeend",
        '<div class="agent-chat__composer-shell"><div class="pinkie-run-native-container"><section class="pk-run pinkie-run-native is-open"><button class="pk-run__dot">dot</button><div class="pk-run__body">body</div></section></div></div>',
      );
      for (const sel of [
        ".pinkie-run-native",
        ".pinkie-run-native .pk-run__dot",
        ".pinkie-run-native .pk-run__body",
      ]) {
        expect(css(sel).color, sel).toBe(
          theme === "dark" ? "rgb(168, 149, 159)" : "rgb(128, 82, 105)",
        );
      }
      const stopped = css(".pinkie-status");
      expect(stopped.animationDuration).toBe("0.36s");
      expect(stopped.animationFillMode).toBe("backwards");
      expect(stopped.fontSize).toBe("13px");
      expect(stopped.backgroundColor).toBe("rgba(255, 253, 254, 0.78)");
      expect(stopped.boxShadow).toContain("rgba(217, 89, 143, 0.14)");
      for (const sel of [".laolao-tool-dot", ".chat-tool-dot"]) {
        expect(css(sel).marginRight, sel).toBe("2px");
        expect(css(sel).backgroundColor, sel).toBe("rgb(201, 92, 142)");
      }
      for (const sel of [".laolao-tool-live-badge", ".chat-tool-live-badge"]) {
        expect(css(sel).backgroundColor, sel).toBe("rgba(217, 80, 141, 0.14)");
        expect(css(sel).color, sel).toBe("rgb(217, 80, 141)");
        expect(css(sel).animationDuration, sel).toBe("1.1s");
      }
      expect(css(".chat-activity-group__body .chat-tool-msg-summary").animationName).toBe("none");
      expect(css(".laolao-tool-active").backgroundColor).toBe(
        theme === "dark" ? "rgba(230, 120, 170, 0.16)" : "rgba(217, 80, 141, 0.1)",
      );
    } finally {
      frame.remove();
    }
  },
);
