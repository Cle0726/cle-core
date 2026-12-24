import { describe, expect, it } from "vitest";
import backdrop from "../../styles/metre-backdrop.css?raw";
import skin from "../../styles/skin-metre.css?raw";

const transparent = [
  "body",
  ".shell",
  "main.content",
  ".card.chat",
  ".chat-main",
  ".chat-thread",
  ".chat-workbench",
  ".chat-workbench__main",
  ".chat-split-container",
  ".laolao-startup-home",
  ".agent-chat__welcome",
];
const solid = ["html", ".shell-nav", "aside.sidebar", ".solid-control", ".solid-scroll"];

describe("Metre backdrop with native skin cascade", () => {
  it.each(["light", "dark"] as const)("keeps only chat surfaces transparent in %s", (theme) => {
    const frame = document.createElement("iframe");
    document.body.append(frame);
    try {
      const doc = frame.contentDocument!;
      const view = frame.contentWindow!;
      // Load the production styles together, not a stripped or simulated skin.
      doc.open();
      doc.write(`<html data-laolao-mode="metre" data-theme="${theme}"><head>
        <style>${backdrop}\n${skin}</style></head><body>
        <div class="shell"><aside class="sidebar"></aside><div class="shell-nav"></div>
        <main class="content"><div class="card chat"><div class="chat-main">
        <div class="chat-thread"><div class="solid-control" style="background:var(--metre-bg)"></div></div>
        <div class="chat-workbench"><div class="chat-workbench__main">
        <div class="solid-scroll" style="background:var(--metre-bg);overflow-y:auto;max-height:100px"></div>
        </div></div><div class="chat-split-container"></div><div class="laolao-startup-home"></div>
        <div class="agent-chat__welcome"></div></div></div></main></div></body></html>`);
      doc.close();
      const colors = (selectors: string[]) =>
        selectors.map(
          (selector) => view.getComputedStyle(doc.querySelector(selector)!).backgroundColor,
        );
      const before = colors([...transparent, ...solid]);
      const palette = theme === "dark" ? "rgb(21, 21, 20)" : "rgb(247, 246, 243)";
      expect(before[0]).toBe(palette);
      expect(before.slice(-2)).toEqual([palette, palette]);
      doc.documentElement.setAttribute("data-pk-metre-backdrop", "");
      expect(colors(transparent)).toEqual(transparent.map(() => "rgba(0, 0, 0, 0)"));
      expect(colors(solid)).toEqual(before.slice(transparent.length));
      const images = transparent.map(
        (selector) => view.getComputedStyle(doc.querySelector(selector)!).backgroundImage,
      );
      expect(images).toEqual(transparent.map(() => "none"));
      doc.documentElement.removeAttribute("data-pk-metre-backdrop");
      expect(colors([...transparent, ...solid])).toEqual(before);
      doc.documentElement.setAttribute("data-laolao-mode", "chat");
      const otherMode = colors([...transparent, ...solid]);
      doc.documentElement.setAttribute("data-pk-metre-backdrop", "");
      expect(colors([...transparent, ...solid])).toEqual(otherMode);
    } finally {
      frame.remove();
    }
  });
});
