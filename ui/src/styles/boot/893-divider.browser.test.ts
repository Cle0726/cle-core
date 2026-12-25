import { expect, it } from "vitest";
import dividerCss from "./893-divider.css?raw";

it.each(["day", "night"] as const)(
  "keeps glass conversation spacing out of Metre (%s)",
  (theme) => {
    const frame = document.createElement("iframe");
    document.body.append(frame);
    try {
      const doc = frame.contentDocument!;
      const win = frame.contentWindow!;
      const root = doc.documentElement;
      root.setAttribute("data-pinkie-native-glass", "1");
      if (theme === "night") {
        root.setAttribute("data-pinkie-night", "");
        root.setAttribute("data-theme", "dark");
      }
      const style = doc.createElement("style");
      style.textContent = dividerCss;
      doc.head.append(style);
      doc.body.innerHTML =
        '<div class="chat-thread-inner"><div class="chat-group user">Question</div><div class="chat-group assistant">Reply</div></div>';
      const thread = doc.querySelector<HTMLElement>(".chat-thread-inner")!;
      const user = doc.querySelector<HTMLElement>(".chat-group.user")!;
      const geometry = () => ({
        top: win.getComputedStyle(thread).paddingTop,
        bottom: win.getComputedStyle(thread).paddingBottom,
        position: win.getComputedStyle(user).position,
        offset: user.getBoundingClientRect().top - thread.getBoundingClientRect().top,
      });
      for (const mode of ["chat", "project", "thinking", "learning", "unrestricted"]) {
        root.setAttribute("data-laolao-mode", mode);
        expect(geometry()).toEqual({
          top: "8px",
          bottom: "24px",
          position: "relative",
          offset: 8,
        });
      }
      root.setAttribute("data-laolao-mode", "metre");
      expect(geometry()).toEqual({
        top: "0px",
        bottom: "0px",
        position: "static",
        offset: 0,
      });
      root.setAttribute("data-laolao-mode", "chat");
      expect(geometry().offset).toBe(8);
      root.removeAttribute("data-pinkie-native-glass");
      expect(geometry()).toEqual({
        top: "0px",
        bottom: "0px",
        position: "static",
        offset: 0,
      });
    } finally {
      frame.remove();
    }
  },
);
