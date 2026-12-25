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

it("preserves the Product timeline column and divider geometry after atomic retirement", () => {
  const frame = document.createElement("iframe");
  frame.style.cssText = "width:820px;height:600px;border:0";
  document.body.append(frame);
  try {
    const doc = frame.contentDocument!;
    const win = frame.contentWindow!;
    doc.documentElement.dataset.pinkieNativeGlass = "1";
    const style = doc.createElement("style");
    style.textContent = controlStyles;
    doc.head.append(style);
    doc.body.innerHTML = fixture
      .replace('class="chat-bubble"', 'class="chat-bubble fade-in"')
      .replace(
        '<div class="chat-thread-inner">',
        '<div class="chat-thread-inner"><div class="chat-group user">User</div>',
      );
    const group = doc.querySelector<HTMLElement>(".chat-group--timeline-step.assistant")!;
    const messages = group.querySelector<HTMLElement>(".chat-group-messages")!;
    const bubble = messages.querySelector<HTMLElement>(".chat-bubble")!;
    // Retained Product redesign constrains assistant columns even on timeline steps.
    messages.style.setProperty("max-width", "calc(100% - 46px)", "important");
    expect(win.getComputedStyle(group).display).toBe("block");
    expect(win.getComputedStyle(messages).display).toBe("block");
    expect(messages.getBoundingClientRect().width).toBe(group.getBoundingClientRect().width);
    expect(win.getComputedStyle(bubble).animationName).toBe("none");
    expect(
      win.getComputedStyle(doc.querySelector(".chat-thread-inner > .chat-group.user")!).position,
    ).toBe("relative");
    const thread = win.getComputedStyle(doc.querySelector(".chat-thread-inner")!);
    expect(thread.paddingTop).toBe("8px");
    expect(thread.paddingBottom).toBe("24px");
    // Classic-shell still has its own retained side-layout sheet. Its min-width
    // rule applies to both message columns and bubbles at important priority.
    // Only narration bypasses this layout box when tool-stream CSS is absent.
    doc.documentElement.dataset.laolaoClassicShell = "1";
    expect(doc.querySelector('link[href*="laolao-side-layout.css"]')).toBeNull();
    expect(win.getComputedStyle(messages).display).toBe("contents");
    expect(bubble.getBoundingClientRect().width).toBe(group.getBoundingClientRect().width);
    // A dirty upgrade may still include the old stylesheet and its stronger
    // min-width rule. The native geometry must work with it as well.
    const sideLayoutLink = doc.createElement("link");
    sideLayoutLink.rel = "stylesheet";
    sideLayoutLink.href = "/laolao-side-layout.css";
    doc.head.append(sideLayoutLink);
    messages.style.setProperty("min-width", "0", "important");
    expect(win.getComputedStyle(messages).display).toBe("contents");
    expect(bubble.getBoundingClientRect().width).toBe(group.getBoundingClientRect().width);
    const foldedToolBody = doc.querySelector(
      ".chat-group.tool[data-cle-folded] > .chat-group-messages",
    )!;
    expect(win.getComputedStyle(foldedToolBody).display).toBe("none");
    // With the old tool-stream stylesheet present its display rule wins.
    messages.style.setProperty("display", "block", "important");
    expect(win.getComputedStyle(messages).display).toBe("block");
  } finally {
    frame.remove();
  }
});

it.each([
  ["native glass + both dark markers", true, true, true],
  ["legacy night marker without native glass", false, true, false],
  ["native theme mode without legacy marker", false, false, true],
] as const)(
  "keeps the Product night disclosure glyph pixel-identical and above non-text contrast (%s)",
  (_label, glass, night, dark) => {
    const frame = document.createElement("iframe");
    document.body.append(frame);
    try {
      const doc = frame.contentDocument!;
      const win = frame.contentWindow!;
      if (glass) {
        doc.documentElement.dataset.pinkieNativeGlass = "1";
      }
      if (night) {
        doc.documentElement.dataset.pinkieNight = "";
      }
      if (dark) {
        doc.documentElement.dataset.themeMode = "dark";
      }
      doc.documentElement.dataset.laolaoMode = "project";
      const style = doc.createElement("style");
      style.textContent = controlStyles;
      doc.head.append(style);
      doc.body.innerHTML = fixture;
      const row = doc.querySelector(".cle-run")!;
      const rgba = win.getComputedStyle(row, "::after").color;
      expect(rgba).toBe("rgba(236, 223, 230, 0.52)");
      expect(
        win
          .getComputedStyle(doc.querySelector(".pinkie-process")!)
          .getPropertyValue("--tr-mute")
          .trim(),
      ).toBe("rgba(236, 223, 230, 0.56)");

      const luminance = (rgb: number[]) =>
        rgb
          .map((n) => n / 255)
          .reduce((sum, n, i) => {
            const linear = n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4;
            return sum + linear * [0.2126, 0.7152, 0.0722][i];
          }, 0);
      const contrast = (fg: number[], bg: number[], alpha: number) => {
        const rendered = fg.map((value, i) => value * alpha + bg[i] * (1 - alpha));
        return (luminance(rendered) + 0.05) / (luminance(bg) + 0.05);
      };
      const [r, g, b, alpha] = rgba.match(/[\d.]+/g)!.map(Number);
      const detail = row.querySelector("span")!;
      const textColor = win.getComputedStyle(row).color;
      expect(textColor).toBe("rgba(236, 223, 230, 0.56)");
      const [tr, tg, tb, textAlpha] = textColor.match(/[\d.]+/g)!.map(Number);
      // The legacy-night skin strengthens the actual argument label further;
      // a theme-mode-only page inherits the row color instead.
      const detailColor = win.getComputedStyle(detail).color;
      expect(detailColor).toBe(night ? "rgb(205, 189, 198)" : textColor);
      const [dr, dg, db, detailAlpha = 1] = detailColor.match(/[\d.]+/g)!.map(Number);
      let legacyTextFails = false;
      // Actual adjacent pixels from the two Product night long-conversation
      // tool disclosures. Also test the existing 4% white hover overlay.
      for (const panel of [
        [30, 26, 33],
        [34, 33, 40],
      ]) {
        for (const background of [panel, panel.map((channel) => channel * 0.96 + 255 * 0.04)]) {
          expect(contrast([r, g, b], background, alpha)).toBeGreaterThanOrEqual(3);
          expect(contrast([r, g, b], background, 0.2)).toBeLessThan(3);
          expect(contrast([tr, tg, tb], background, textAlpha)).toBeGreaterThanOrEqual(4.5);
          expect(contrast([dr, dg, db], background, detailAlpha)).toBeGreaterThanOrEqual(4.5);
          legacyTextFails ||= contrast([tr, tg, tb], background, alpha) < 4.5;
        }
      }
      expect(legacyTextFails).toBe(true);
    } finally {
      frame.remove();
    }
  },
);
