/// <reference types="vite/client" />

import { expect, it } from "vitest";
import redesign from "./skin-redesign.css?raw";
import theme from "./skin-theme.css?raw";

it.each(["windows", "macos"])(
  "draws only the stop ring on %s, even while focused and running",
  (platform) => {
    const frame = document.createElement("iframe");
    document.body.append(frame);
    try {
      const doc = frame.contentDocument!;
      const win = frame.contentWindow!;
      doc.documentElement.dataset.pinkiePlatform = platform;
      doc.documentElement.dataset.pinkieRunning = "1";
      doc.documentElement.style.setProperty("--accent", "hotpink");
      const style = doc.createElement("style");
      style.textContent = theme + "\n" + redesign;
      doc.head.append(style);
      const input = doc.createElement("div");
      input.className = "agent-chat__input";
      const stop = document.createElement("button");
      stop.style.transition = "none";
      stop.className = "chat-send-btn chat-send-btn--stop";
      input.append(stop);
      doc.body.append(input);
      stop.focus();

      const ring = win.getComputedStyle(stop, "::after");
      const composerRing = win.getComputedStyle(input, "::after");
      expect(composerRing.content).toBe("none");
      expect(composerRing.backgroundImage).toBe("none");
      expect(ring.content).toBe('""');
      expect(win.getComputedStyle(stop).boxShadow).not.toContain("1px inset");
      expect(ring.pointerEvents).toBe("none");
      expect(ring.animationName).toBe(
        win.matchMedia("(prefers-reduced-motion: reduce)").matches ? "none" : "r2-turn",
      );
      doc.documentElement.dataset.r2Off = "";
      expect(ring.animationName).toBe("none");
      expect(win.getComputedStyle(stop).boxShadow).toContain("1px inset");
    } finally {
      frame.remove();
    }
  },
);
