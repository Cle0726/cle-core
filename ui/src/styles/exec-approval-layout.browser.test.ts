/// <reference types="vite/client" />

import { describe, expect, it } from "vitest";
import baseCss from "./base.css?raw";
import componentsCss from "./components.css?raw";

// Only static labels and inert buttons. Reproduce the slot boundary: the card
// cannot inherit the dialog's max-height through a default-styled <slot>.
function withCard(width: number, height: number, run: (card: HTMLElement) => void) {
  const frame = document.createElement("iframe");
  frame.style.cssText = `display:block;width:${width}px;height:${height}px;border:0`;
  document.body.append(frame);
  try {
    const doc = frame.contentDocument!;
    const style = doc.createElement("style");
    style.textContent = [baseCss, componentsCss, ".exec-approval-card { animation: none; }"].join(
      "\n",
    );
    doc.head.append(style);
    const host = doc.createElement("div");
    doc.body.append(host);
    const shadow = host.attachShadow({ mode: "open" });
    shadow.innerHTML = `
      <style>
        section {
          position: fixed;
          top: 50%;
          left: 50%;
          transform: translate(-50%, -50%);
          width: min(540px, calc(100vw - 48px));
          max-height: calc(100dvh - 48px);
        }
        @media (max-width: 640px) {
          section { width: calc(100vw - 24px); max-height: 90dvh; }
        }
      </style>
      <section><slot></slot></section>`;
    host.innerHTML = `
      <div class="exec-approval-card">
        <div class="exec-approval-header">
          <div><div class="exec-approval-title">Preview</div><div class="exec-approval-sub">Sample</div></div>
        </div>
        <div class="exec-approval-command mono">Sample text</div>
        <div class="exec-approval-meta">
          <div class="exec-approval-meta-row"><span>Session</span><span>Sample</span></div>
        </div>
        <div class="exec-approval-actions">
          <button class="btn primary" type="button">First</button>
          <button class="btn" type="button">Second</button>
          <button class="btn danger" type="button">Last</button>
        </div>
      </div>`;
    run(host.querySelector<HTMLElement>(".exec-approval-card")!);
  } finally {
    frame.remove();
  }
}

describe("approval card layout", () => {
  it.each([
    [320, 480],
    [760, 360],
  ])("wraps long fields and scrolls to actions at %d×%d", (w, h) => {
    withCard(w, h, (card) => {
      const meta = card.querySelector<HTMLElement>(".exec-approval-meta")!;
      meta.querySelector("span:last-child")!.textContent = "M".repeat(64);
      const error = card.ownerDocument.createElement("div");
      error.className = "exec-approval-error";
      error.textContent = "W".repeat(128);
      meta.after(error);

      const label = card.ownerDocument.createRange();
      label.selectNodeContents(meta.querySelector("span:first-child")!);
      expect(label.getClientRects()).toHaveLength(1);
      expect(meta.scrollWidth).toBeLessThanOrEqual(meta.clientWidth);
      expect(card.scrollWidth).toBeLessThanOrEqual(card.clientWidth);
      const preview = card.querySelector<HTMLElement>(".exec-approval-command")!;
      expect(preview.scrollHeight).toBe(preview.clientHeight);
      const bounds = card.getBoundingClientRect();
      expect(bounds.top).toBeGreaterThanOrEqual(0);
      expect(bounds.bottom).toBeLessThanOrEqual(h);
      expect(card.scrollHeight).toBeGreaterThan(card.clientHeight);
      card.scrollTop = card.scrollHeight;
      expect(card.scrollTop).toBeGreaterThan(0);
      const last = card.querySelector<HTMLElement>("button:last-child")!;
      last.focus();
      expect(card.ownerDocument.activeElement).toBe(last);
      expect(last.getBoundingClientRect().bottom).toBeLessThanOrEqual(bounds.bottom);
      expect(last.getBoundingClientRect().top).toBeGreaterThanOrEqual(bounds.top);
    });
  });

  it("keeps a long preview independently scrollable and leaves space for button focus", () => {
    withCard(320, 360, (card) => {
      const preview = card.querySelector<HTMLElement>(".exec-approval-command")!;
      preview.textContent = "Preview line\n".repeat(60);
      const meta = card.querySelector<HTMLElement>(".exec-approval-meta")!;
      meta.querySelector("span:last-child")!.textContent = "M".repeat(160);
      const bounds = card.getBoundingClientRect();
      expect(preview.clientHeight).toBeGreaterThan(60);
      expect(preview.getBoundingClientRect().bottom).toBeLessThanOrEqual(
        meta.getBoundingClientRect().top,
      );
      preview.scrollTop = preview.scrollHeight;
      const position = preview.scrollTop;
      expect(position).toBeGreaterThan(0);
      expect(card.scrollTop).toBe(0);

      const buttons = Array.from(card.querySelectorAll("button"));
      for (const button of [...buttons, ...buttons.slice(0, -1).toReversed()]) {
        button.focus();
        const rect = button.getBoundingClientRect();
        expect(card.ownerDocument.activeElement).toBe(button);
        expect(rect.top).toBeGreaterThanOrEqual(bounds.top + 4);
        expect(rect.bottom).toBeLessThanOrEqual(bounds.bottom - 4);
        expect(preview.scrollTop).toBe(position);
      }
      expect(card.scrollTop).toBeGreaterThan(0);
    });
  });

  it("keeps the short desktop card at its natural height", () => {
    withCard(1100, 800, (card) => {
      expect(card.scrollHeight).toBe(card.clientHeight);
      expect(card.getBoundingClientRect().width).toBe(540);
      const buttons = card.querySelectorAll("button");
      expect(buttons[0].offsetTop).toBe(buttons[2].offsetTop);
    });
  });
});
