/// <reference types="vite/client" />

import { expect, it } from "vitest";
import redesign from "./skin-redesign.css?raw";

it("keeps the 46px assistant process-text reserve during mixed native/legacy ownership", () => {
  const root = document.documentElement;
  const attrs = [
    "data-laolao-mode",
    "data-laolao-plain-composer",
    "data-r2-off",
    "data-pinkie-wb",
    "data-laolao-workspace-split",
    "data-laolao-workspace-dock",
    "data-laolao-browser-workspace",
  ] as const;
  const previous = attrs.map((attr) => [attr, root.getAttribute(attr)] as const);
  const style = document.createElement("style");
  style.textContent = redesign;
  document.head.append(style);
  const legacy = document.createElement("style");
  // Exact conflicting legacy process-card and tool-stream declarations.
  legacy.textContent = `
    .chat-group--timeline-step { width: 100%; display: block; }
    .chat-group--timeline-step > .chat-group-messages { display: block; margin: 0; padding: 0; }
    .pinkie-process .chat-group--timeline-step > .chat-group-messages { max-width: none; width: auto; }
  `;
  const link = (name: string) => {
    const el = document.createElement("link");
    el.rel = "stylesheet";
    el.href = `data:text/css,/*${name}*/`;
    document.head.append(el);
    return el;
  };
  const processLink = link("laolao-process-card.css");
  const oldRedesign = link("laolao-redesign.css");
  oldRedesign.remove();
  const fixture = document.createElement("div");
  fixture.style.cssText = "container: pinkiechat / inline-size; width: 710px;";
  fixture.innerHTML = `
    <div class="pinkie-process">
      <div class="chat-group assistant chat-group--timeline-step">
        <div class="chat-group-messages"><div class="chat-bubble">reply</div></div>
      </div>
      <div class="chat-group tool chat-group--timeline-step"><div class="chat-group-messages">tool</div></div>
    </div>
  `;
  document.body.append(fixture);
  const group = fixture.querySelector<HTMLElement>(".chat-group.assistant")!;
  const messages = group.querySelector<HTMLElement>(".chat-group-messages")!;
  const tool = fixture.querySelector<HTMLElement>(".chat-group.tool")!;
  const width = (el: HTMLElement) => el.getBoundingClientRect().width;
  try {
    for (const attr of attrs) {
      root.removeAttribute(attr);
    }
    root.setAttribute("data-laolao-mode", "project");
    document.head.append(legacy);
    // Simulate the retained styles' priority; never add forced declarations
    // to the native stylesheet.
    const [step, column, reset] = [...legacy.sheet!.cssRules] as CSSStyleRule[];
    step.style.setProperty("display", "block", "important");
    column.style.setProperty("display", "block", "important");
    column.style.setProperty("margin", "0", "important");
    column.style.setProperty("padding", "0", "important");
    reset.style.setProperty("max-width", "none", "important");
    reset.style.setProperty("width", "auto", "important");
    expect(width(group)).toBe(664);
    expect(width(messages)).toBe(664);
    expect(width(tool)).toBe(710);

    // No double reserve if the old redesign stylesheet is still active.
    document.head.append(oldRedesign);
    expect(width(group)).toBe(710);
    oldRedesign.remove();
    processLink.remove();
    expect(width(group)).toBe(710);
    document.head.append(processLink);

    // Narrow layout and Metre keep their own full-width row contract.
    fixture.style.width = "680px";
    expect(width(group)).toBe(680);
    fixture.style.width = "710px";
    root.setAttribute("data-laolao-mode", "metre");
    expect(width(group)).toBe(710);
    root.setAttribute("data-laolao-mode", "project");
    root.setAttribute("data-pinkie-wb", "on");
    expect(width(group)).toBe(710);
    root.removeAttribute("data-pinkie-wb");
    root.setAttribute("data-laolao-workspace-split", "1");
    expect(width(group)).toBe(710);
  } finally {
    fixture.remove();
    style.remove();
    legacy.remove();
    processLink.remove();
    oldRedesign.remove();
    for (const [attr, value] of previous) {
      if (value === null) {
        root.removeAttribute(attr);
      } else {
        root.setAttribute(attr, value);
      }
    }
  }
});
