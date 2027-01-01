/// <reference types="vite/client" />

import { expect, it } from "vitest";
import redesign from "./skin-redesign.css?raw";
import theme from "./skin-theme.css?raw";

it("keeps one rotating Windows stop ring without animating the full composer", () => {
  const frame = document.createElement("iframe");
  document.body.append(frame);
  try {
    const doc = frame.contentDocument!;
    const win = frame.contentWindow!;
    doc.documentElement.dataset.pinkiePlatform = "windows";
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

    const ring = win.getComputedStyle(stop, "::after");
    expect(win.getComputedStyle(input, "::after").animationName).toBe("none");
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
});
