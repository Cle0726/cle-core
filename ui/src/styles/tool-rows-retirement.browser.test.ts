/// <reference types="vite/client" />

import { describe, expect, it } from "vitest";
import baseStyles from "../styles.css?inline";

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

const fixture = `
  <div class="chat-thread"><div class="chat-thread-inner"><div class="chat-group chat-group--process"><div class="chat-group-messages">
    <details class="pinkie-process" open>
      <summary class="pinkie-process__summary">Progress</summary>
      <div class="pinkie-process__rows">
        <div class="chat-group assistant chat-group--timeline-step"><div class="chat-group-messages"><div class="chat-bubble"><div class="chat-text"><p>Checking the document.</p></div></div></div></div>
        <div class="chat-group tool chat-group--timeline-step chat-group--timeline-tools" data-cle-folded>
          <button class="cle-run" data-kind="read" aria-expanded="false"><i></i><b>Read two files</b><span>README.md</span></button>
          <div class="chat-group-messages"><div class="chat-bubble--tool-shell">first hidden</div></div>
        </div>
        <div class="chat-group tool chat-group--timeline-step chat-group--timeline-tools" data-cle-member data-cle-folded><div class="chat-group-messages">second hidden</div></div>
        <div class="chat-group tool chat-group--timeline-step chat-group--timeline-tools" data-cle-member data-cle-folded><div class="chat-group-messages">third hidden</div></div>
      </div>
    </details>
  </div></div></div></div>`;

describe("native tool row geometry without Product CSS", () => {
  it.each([false, true])("keeps folded rows flat and narration aligned (dark=%s)", (dark) => {
    const frame = document.createElement("iframe");
    frame.style.cssText = "width:820px;height:600px;border:0";
    document.body.append(frame);
    try {
      const doc = frame.contentDocument!;
      const view = frame.contentWindow!;
      const root = doc.documentElement;
      root.setAttribute("data-laolao-mode", "chat");
      root.setAttribute("data-theme-mode", dark ? "dark" : "light");
      if (dark) {
        root.setAttribute("data-pinkie-night", "");
      }
      const style = doc.createElement("style");
      style.textContent = controlStyles;
      doc.head.append(style);
      doc.body.innerHTML = fixture;
      const get = (selector: string) => doc.querySelector(selector)!;
      const computed = (selector: string) => view.getComputedStyle(get(selector));
      const assistant = ".pinkie-process .chat-group.assistant .chat-bubble";
      expect(computed(assistant).padding).toBe("0px");
      expect(computed(assistant).margin).toBe("8px 0px 4px");
      expect(view.getComputedStyle(get(assistant), "::before").display).toBe("none");
      expect(computed(".pinkie-process__rows").padding).toBe("0px");
      expect(computed(".chat-group.tool[data-cle-folded] > .chat-group-messages").display).toBe(
        "none",
      );
      for (const group of doc.querySelectorAll("[data-cle-member][data-cle-folded]")) {
        expect(view.getComputedStyle(group).display).toBe("none");
        expect(group.getBoundingClientRect().height).toBe(0);
      }
      expect(get(".cle-run").getBoundingClientRect().height).toBe(28);
      expect(computed(".pinkie-process").getPropertyValue("--tr-read").trim()).toBe(
        dark ? "#8ec0ff" : "#2f7fe0",
      );
    } finally {
      frame.remove();
    }
  });
});
