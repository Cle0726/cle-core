/// <reference types="vite/client" />

import { expect, it } from "vitest";
import { startFeedback } from "../pages/config/feedback-boot.ts";
import baseCss from "./base.css?raw";
import feedbackCss from "./feedback.css?raw";

it.each([
  [390, 240, false, true],
  [760, 500, false, false],
  [820, 520, true, false],
  [1440, 900, true, false],
] as const)(
  "keeps five preview rows and reachable actions at %sx%s (night: %s)",
  async (width, height, night, short) => {
    const frame = document.createElement("iframe");
    frame.style.cssText = `display:block;width:${width}px;height:${height}px;border:0`;
    document.body.append(frame);
    const doc = frame.contentDocument!;
    const win = frame.contentWindow!;
    if (night) {
      doc.documentElement.setAttribute("data-pinkie-night", "");
      doc.documentElement.setAttribute("data-theme", "dark");
    }
    const style = doc.createElement("style");
    style.textContent = [baseCss, feedbackCss].join("\n");
    doc.head.append(style);
    const target = new EventTarget();
    const boot = startFeedback({
      document: doc,
      location: { search: "" },
      addEventListener: target.addEventListener.bind(target),
      removeEventListener: target.removeEventListener.bind(target),
      __laolaoSidebar: {
        gwRequest: async (method: string) => {
          if (method === "pinkie.feedback.status") {
            return { ok: true, isRelease: false, asked: true };
          }
          if (method === "pinkie.feedback.preview") {
            return {
              count: 1,
              items: [{ kind: "fixture", text: "Synthetic preview ".repeat(100) }],
            };
          }
          throw new Error("Unexpected fixture request");
        },
      },
    });
    try {
      expect(boot).not.toBeNull();
      await boot!.openPreview();
      const dialog = doc.querySelector<HTMLElement>(".pinkie-feedback-modal--wide")!;
      const close = dialog.querySelector<HTMLButtonElement>(".pinkie-feedback-modal__close")!;
      const pre = dialog.querySelector<HTMLElement>(".pinkie-feedback-modal__pre")!;
      const done = dialog.querySelector<HTMLButtonElement>(".pinkie-feedback-modal__btn")!;
      expect(dialog.children.length).toBe(5);
      const rule = [...style.sheet!.cssRules].find(
        (entry): entry is CSSStyleRule =>
          "selectorText" in entry && entry.selectorText === ".pinkie-feedback-modal--wide",
      );
      expect(rule?.style.gridTemplateRows).toBe("auto auto auto minmax(64px, 1fr) auto");
      expect(rule?.style.overflow).toBe("auto");
      expect(win.getComputedStyle(dialog).overflowY).toBe("auto");
      expect(win.getComputedStyle(pre).overflowY).toBe("auto");
      if (short) {
        expect(dialog.scrollHeight).toBeGreaterThan(dialog.clientHeight);
      }
      const backdrop = dialog.closest<HTMLElement>(".pinkie-feedback-modal-backdrop")!;
      backdrop.hidden = true;
      expect(win.getComputedStyle(backdrop).display).toBe("none");
      backdrop.hidden = false;
      expect(pre.getBoundingClientRect().height).toBeGreaterThanOrEqual(64);
      close.scrollIntoView({ block: "nearest" });
      const closeRect = close.getBoundingClientRect();
      expect(
        close.contains(
          doc.elementFromPoint(
            closeRect.x + closeRect.width / 2,
            closeRect.y + closeRect.height / 2,
          ),
        ),
      ).toBe(true);
      const scrollAtTop = dialog.scrollTop;
      done.scrollIntoView({ block: "nearest" });
      if (short) {
        expect(dialog.scrollTop).toBeGreaterThan(scrollAtTop);
      }
      const rect = done.getBoundingClientRect();
      expect(
        done.contains(doc.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)),
      ).toBe(true);
      done.click();
      expect(doc.querySelector(".pinkie-feedback-modal--wide")).toBeNull();
    } finally {
      boot?.dispose();
      frame.remove();
    }
  },
);
