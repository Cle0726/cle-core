import { expect, it } from "vitest";
import base from "./base.css?inline";
import companion from "./companion.css?inline";
import redesign from "./skin-redesign.css?inline";

it.each(["project", "learning"])(
  "switches the two %s companion image layers atomically when motion is reduced",
  (mode) => {
    const root = document.documentElement;
    const oldMode = root.getAttribute("data-laolao-mode");
    const oldReduce = root.getAttribute("data-pinkie-reduce-motion");
    const style = document.createElement("style");
    // Same app-controlled media-query rewrite as the installed motion bridge.
    style.textContent = [base, companion, redesign]
      .join("\n")
      .replaceAll("(prefers-reduced-motion: reduce)", "all")
      .replaceAll("(prefers-reduced-motion: no-preference)", "not all");
    root.setAttribute("data-laolao-mode", mode);
    root.setAttribute("data-pinkie-reduce-motion", "");
    document.head.append(style);
    const fixture = document.createElement("div");
    fixture.innerHTML = `<div class="pinkie-buddy"><button class="pinkie-buddy__figure"><img class="pinkie-buddy__img is-front"><img class="pinkie-buddy__img"></button></div>`;
    document.body.append(fixture);
    try {
      const [front, back] = fixture.querySelectorAll<HTMLImageElement>(".pinkie-buddy__img");
      expect([getComputedStyle(front!).opacity, getComputedStyle(back!).opacity]).toEqual([
        "1",
        "0",
      ]);
      // Mirrors the class flip performed in the image load callback by both
      // native companion-controller and the still-installed Product injection.
      back!.classList.add("is-front");
      front!.classList.remove("is-front");
      expect([getComputedStyle(front!).opacity, getComputedStyle(back!).opacity]).toEqual([
        "0",
        "1",
      ]);
      expect(front!.getAnimations()).toHaveLength(0);
      expect(back!.getAnimations()).toHaveLength(0);
      expect(getComputedStyle(back!).transitionDuration).toBe("0s");
    } finally {
      fixture.remove();
      style.remove();
      if (oldMode === null) {
        root.removeAttribute("data-laolao-mode");
      } else {
        root.setAttribute("data-laolao-mode", oldMode);
      }
      if (oldReduce === null) {
        root.removeAttribute("data-pinkie-reduce-motion");
      } else {
        root.setAttribute("data-pinkie-reduce-motion", oldReduce);
      }
    }
  },
);

it("preserves the companion crossfade when the application allows motion", () => {
  const style = document.createElement("style");
  style.textContent = [base, companion, redesign]
    .join("\n")
    .replaceAll("(prefers-reduced-motion: reduce)", "not all")
    .replaceAll("(prefers-reduced-motion: no-preference)", "all");
  document.head.append(style);
  const image = document.createElement("img");
  image.className = "pinkie-buddy__img";
  document.body.append(image);
  try {
    const css = getComputedStyle(image);
    expect(css.transitionProperty).toContain("opacity");
    expect(css.transitionDuration).toContain("0.28s");
  } finally {
    image.remove();
    style.remove();
  }
});
