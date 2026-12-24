/// <reference types="vite/client" />

import { describe, expect, it } from "vitest";
import { createLearningStage } from "../lib/learning-suite/stage-view.ts";
import { createStudyDeskController } from "../lib/study-desk/study-desk.ts";
import learningCss from "./learning-stage.css?inline";
import deskCss from "./study-desk-core.css?inline";

describe("learning fallback visibility follows the native Study Desk owner", () => {
  it.each([
    [390, "light"],
    [820, "dark"],
  ] as const)("keeps only the owning stage at %ipx/%s", (width, theme) => {
    const frame = document.createElement("iframe");
    frame.style.cssText = `width:${width}px;height:800px;border:0`;
    document.body.append(frame);
    const doc = frame.contentDocument!;
    const win = frame.contentWindow!;
    doc.documentElement.dataset.laolaoMode = "learning";
    doc.documentElement.dataset.pinkieDeskPreview = "1";
    doc.documentElement.dataset.themeMode = theme;
    doc.documentElement.toggleAttribute("data-pinkie-night", theme === "dark");
    const style = doc.createElement("style");
    // Study Desk styles precede the learning stage's boot slot.
    style.textContent = deskCss + "\n" + learningCss;
    doc.head.append(style);
    doc.body.innerHTML = `
      <main class="chat-main">
        <div class="laolao-companion"><button>旧陪伴入口</button></div>
        <div class="agent-chat__composer-shell"><div class="agent-chat__composer-actions"></div></div>
      </main>`;
    const key = `agent:learning:fixture-fallback-${width}`;
    const storageKey = `pinkie-desk-pages:${key}`;
    const saved = win.localStorage.getItem(storageKey);
    win.localStorage.removeItem(storageKey);
    const desk = createStudyDeskController({
      document: doc,
      window: win,
      getSessionKey: () => key,
    });
    const fallback = createLearningStage({
      document: doc,
      window: win,
      request: () => async () => ({ ok: true, dueCount: 0 }),
      uid: () => "fixture-fallback",
      now: () => 100_000,
      setTimeout: () => 1,
      clearTimeout: () => {},
      createDomObserver: () => null,
      studyDesk: () => undefined,
      deskReward: () => undefined,
      studyConversation: () => undefined,
      deskChat: () => undefined,
      library: () => undefined,
      inline: () => ({ hasActivity: () => false }),
      selectionActions: () => undefined,
    });
    const displays = () =>
      [".laolao-learning-stage", ".laolao-learning-notebook-button", ".laolao-companion"].map(
        (selector) => win.getComputedStyle(doc.querySelector(selector)!).display,
      );
    const shown = () => expect(displays().every((display) => display !== "none")).toBe(true);
    const hidden = () => expect(displays()).toEqual(["none", "none", "none"]);
    try {
      fallback.start();
      fallback.render({
        enabled: true,
        revision: 1,
        current: {
          id: "fixture-activity",
          kind: "batch",
          items: [
            {
              id: "fixture-question",
              kind: "single_choice",
              question: "合成学习题",
              options: [
                { id: "A", label: "选项甲" },
                { id: "B", label: "选项乙" },
              ],
            },
          ],
        },
      });
      expect(doc.querySelector(".laolao-learning-stage__question")?.textContent).toBe("合成学习题");
      expect(doc.documentElement.hasAttribute("data-pinkie-study-desk")).toBe(false);
      shown();

      // Use the real desk controller to publish chat/desk markers rather than
      // hand-writing a synthetic attribute onto the document.
      desk.reconcile();
      expect(doc.documentElement.dataset.pinkieStudyDesk).toBe("chat");
      hidden();
      expect(doc.querySelector("#pinkie-study-desk .rail")).not.toBeNull();

      // Negative control: remove only the ownership rule from the actual CSSOM.
      // While the desk owns learning, the still-mounted fallback would reappear.
      const sheet = style.sheet!;
      const index = [...sheet.cssRules].findIndex(
        (rule) =>
          "selectorText" in rule &&
          (rule as CSSStyleRule).selectorText.includes("html[data-pinkie-study-desk]") &&
          (rule as CSSStyleRule).selectorText.includes(".laolao-learning-stage,") &&
          (rule as CSSStyleRule).selectorText.includes(".laolao-learning-notebook-button"),
      );
      expect(index).toBeGreaterThanOrEqual(0);
      const original = sheet.cssRules[index]!.cssText;
      sheet.deleteRule(index);
      shown();
      sheet.insertRule(original, index);
      hidden();

      desk.go("stage");
      expect(doc.documentElement.dataset.pinkieStudyDesk).toBe("desk");
      hidden();
      const stage = doc.querySelector<HTMLElement>(
        '#pinkie-study-desk section.view[data-view="stage"]',
      );
      expect(stage?.isConnected).toBe(true);
      expect(stage?.getBoundingClientRect().height).toBeGreaterThan(0);
      expect(win.getComputedStyle(stage!).display).not.toBe("none");

      desk.go("chat");
      expect(doc.documentElement.dataset.pinkieStudyDesk).toBe("chat");
      hidden();

      desk.destroy();
      expect(doc.documentElement.hasAttribute("data-pinkie-study-desk")).toBe(false);
      shown();
    } finally {
      fallback.stop();
      desk.destroy();
      if (saved === null) {
        win.localStorage.removeItem(storageKey);
      } else {
        win.localStorage.setItem(storageKey, saved);
      }
      frame.remove();
    }
  });
});
