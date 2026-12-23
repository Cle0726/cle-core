/// <reference types="vite/client" />

import { describe, expect, it } from "vitest";
import baseStyles from "../styles.css?inline";

// Match the boot stylesheet registry: base stylesheet first, then boot styles
// by filename. The optional legacy skin stylesheets are intentionally absent.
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

const modes = ["chat", "project", "thinking", "learning", "unrestricted"] as const;

describe("native divider rendering after the legacy skin is retired", () => {
  it.each(modes)("matches the day and night divider for %s", (mode) => {
    const frame = document.createElement("iframe");
    frame.style.cssText = "width:820px;height:600px;border:0";
    document.body.append(frame);
    try {
      const doc = frame.contentDocument!;
      const view = frame.contentWindow!;
      const root = doc.documentElement;
      const style = doc.createElement("style");
      style.textContent = controlStyles;
      doc.head.append(style);
      const fixture = `
        <div class="chat-thread"><div class="chat-thread-inner">
          <div class="chat-group user"><div class="chat-line user"><div class="chat-bubble"><div class="chat-text"><p>first</p></div></div></div></div>
          <div class="chat-group assistant"><div class="chat-line assistant"><div class="chat-bubble"><div class="chat-text"><p>answer</p></div></div></div></div>
          <div class="chat-group user"><div class="chat-line user"><div class="chat-bubble"><div class="chat-text"><p>next</p></div></div></div></div>
        </div></div>`;
      const css = (selector: string, pseudo?: string) =>
        view.getComputedStyle(doc.querySelector(selector)!, pseudo);
      const user = ".chat-group.user:last-child";
      const snapshot = () => ({
        gradient: css(".chat-thread").backgroundImage,
        outerPadding: [
          css(".chat-thread-inner").paddingTop,
          css(".chat-thread-inner").paddingBottom,
        ],
        userPosition: css(user).position,
        userSpacing: [css(user).marginTop, css(user).paddingTop],
        userBubble: css(`${user} .chat-bubble`),
        assistantBubble: css(".chat-group.assistant .chat-bubble"),
        userText: css(`${user} .chat-text p`).color,
        star: css(user, "::after").content,
        starColor: css(user, "::after").color,
      });

      for (const dark of [false, true]) {
        root.setAttribute("data-laolao-mode", mode);
        root.setAttribute("data-theme-mode", dark ? "dark" : "light");
        root.removeAttribute("data-pinkie-night");
        const check = () => {
          const styles = snapshot();
          expect(styles.gradient).toContain(
            dark ? "rgba(28, 19, 32, 0.66)" : "rgba(255, 249, 251, 0.74)",
          );
          expect(styles.outerPadding).toEqual(["8px", "24px"]);
          expect(styles.userPosition).toBe("relative");
          expect(styles.userSpacing).toEqual(["30px", "26px"]);
          expect(styles.userBubble.backgroundImage).toBe("none");
          expect(styles.userBubble.boxShadow).toBe("none");
          expect(styles.userBubble.borderTopWidth).toBe("0px");
          expect(styles.userBubble.borderRightWidth).toBe("3px");
          expect(styles.userBubble.borderRightColor).toBe(
            dark ? "rgb(255, 127, 179)" : "rgb(233, 79, 145)",
          );
          expect(styles.userBubble.padding).toBe("2px 14px 2px 4px");
          expect(styles.assistantBubble.backgroundImage).toBe("none");
          expect(styles.assistantBubble.padding).toBe("4px 4px 2px");
          expect(styles.userText).toBe(dark ? "rgb(255, 198, 221)" : "rgb(138, 47, 90)");
          expect(styles.star).toBe('"✦"');
          expect(styles.starColor).toBe(dark ? "rgb(255, 156, 198)" : "rgb(240, 122, 174)");
          expect(css(".chat-group.user:first-child", "::after").display).toBe("none");
        };
        doc.body.innerHTML = fixture;
        check();

        // Native surfaces using data-theme only use the same night palette.
        root.removeAttribute("data-theme-mode");
        root.setAttribute("data-theme", dark ? "dark" : "light");
        doc.body.innerHTML = fixture;
        check();
        root.removeAttribute("data-theme");
      }
      root.setAttribute("data-laolao-mode", "metre");
      expect(view.getComputedStyle(root).getPropertyValue("--pv-accent").trim()).toBe("");
    } finally {
      frame.remove();
    }
  });
});
