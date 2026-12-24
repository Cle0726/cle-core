/// <reference types="vite/client" />

import { expect, it } from "vitest";
import glassStyles from "./boot/990-glass.css?raw";
import recapStyles from "./recap.css?raw";

it("uses the opaque theme surface for the recap card in classic and Metre modes", () => {
  const root = document.documentElement;
  const previousStyle = root.getAttribute("style");
  const attrs = ["data-laolao-mode", "data-theme-mode", "data-pinkie-night"] as const;
  const previous = attrs.map((attr) => [attr, root.getAttribute(attr)] as const);
  const styles = document.createElement("style");
  styles.textContent = [recapStyles, glassStyles].join("\n");
  document.head.append(styles);
  const card = document.createElement("div");
  card.className = "laolao-startup-home__recap";
  document.body.append(card);
  const background = () => getComputedStyle(card).backgroundColor;
  try {
    root.setAttribute("data-laolao-mode", "chat");
    root.removeAttribute("data-pinkie-night");
    root.setAttribute("data-theme-mode", "light");
    expect(background()).toBe("rgb(255, 255, 255)");
    // Explicit fixture/theme override must win over the glass skin's
    // important theme declaration, not merely be a normal inline variable.
    root.style.setProperty("--popover", "#fffdfd", "important");
    expect(background()).toBe("rgb(255, 253, 253)");
    root.style.removeProperty("--popover");
    root.setAttribute("data-theme-mode", "dark");
    expect(background()).toBe("rgb(43, 35, 41)");
    root.setAttribute("data-laolao-mode", "metre");
    root.style.setProperty("--metre-surface", "#232321", "important");
    expect(background()).toBe("rgb(35, 35, 33)");
  } finally {
    card.remove();
    styles.remove();
    if (previousStyle === null) {
      root.removeAttribute("style");
    } else {
      root.setAttribute("style", previousStyle);
    }
    for (const [attr, value] of previous) {
      if (value === null) {
        root.removeAttribute(attr);
      } else {
        root.setAttribute(attr, value);
      }
    }
  }
});
