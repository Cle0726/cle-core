import { afterEach, beforeEach, expect, it } from "vitest";
import { PINKIE_ICONS } from "../lib/pinkie-icons.ts";
import base from "./base.css?inline";
import icons from "./boot/824-pinkie-icons.css?inline";
import foundation from "./boot/826-pinkie-icons-foundation.css?inline";

let style: HTMLStyleElement | undefined;
let fixture: HTMLElement | undefined;
let priorReduceMotion: string | null;

beforeEach(() => {
  priorReduceMotion = document.documentElement.getAttribute("data-pinkie-reduce-motion");
  document.documentElement.removeAttribute("data-pinkie-reduce-motion");
});

afterEach(() => {
  style?.remove();
  fixture?.remove();
  if (priorReduceMotion === null) {
    document.documentElement.removeAttribute("data-pinkie-reduce-motion");
  } else {
    document.documentElement.setAttribute("data-pinkie-reduce-motion", priorReduceMotion);
  }
});

it("keeps the legacy zero-duration SVG motion contract under the native base reduced-motion rule", () => {
  style = document.createElement("style");
  // Select the real OS reduced-motion branch in the browser fixture without
  // depending on the runner's operating-system preference.
  style.textContent = [base, icons, foundation]
    .join("\n")
    .replaceAll("(prefers-reduced-motion: no-preference)", "not all")
    .replaceAll("(prefers-reduced-motion: reduce)", "all");
  document.head.append(style);
  fixture = document.createElement("div");
  fixture.innerHTML = `
    <button>${PINKIE_ICONS.markup("more")}</button>
    <button><svg id="generic" viewBox="0 0 24 24"><path d="M0 0h24"/></svg></button>
    <article><svg id="content" viewBox="0 0 24 24"><path d="M0 0h24"/></svg></article>`;
  document.body.append(fixture);
  for (const selector of [".pinkie-ic", ".pinkie-ic .pk-dot", "#generic"]) {
    const css = getComputedStyle(fixture.querySelector(selector)!);
    expect(css.animationName, selector).toBe("none");
    expect(css.transitionProperty, selector).toBe("none");
    expect(css.transitionDuration, selector).toBe("0s");
  }
  // Outside the icon/interactive SVG scope, base.css still owns its duration.
  expect(getComputedStyle(fixture.querySelector("#content")!).transitionDuration).toBe("1e-05s");
});

it("preserves normal icon motion and only disables it for the application opt-out", () => {
  style = document.createElement("style");
  style.textContent = [base, icons, foundation]
    .join("\n")
    .replaceAll("(prefers-reduced-motion: no-preference)", "all")
    .replaceAll("(prefers-reduced-motion: reduce)", "not all");
  document.head.append(style);
  fixture = document.createElement("div");
  fixture.innerHTML = `<button aria-pressed="true">${PINKIE_ICONS.markup("more")}</button>`;
  document.body.append(fixture);
  const svg = fixture.querySelector(".pinkie-ic")!;
  const mark = fixture.querySelector(".pk-f")!;
  expect(getComputedStyle(svg).transitionDuration).toBe("0.3s");
  expect(getComputedStyle(mark).animationName).toBe("pinkie-ic-breathe");
  expect(getComputedStyle(svg).getPropertyValue("--pinkie-reduced-motion-duration")).toBe("");
  document.documentElement.setAttribute("data-pinkie-reduce-motion", "");
  for (const node of [svg, mark]) {
    const css = getComputedStyle(node);
    expect(css.animationName).toBe("none");
    expect(css.transitionProperty).toBe("none");
    expect(css.transitionDuration).toBe("0s");
  }
});

it.each(["application", "OS"] as const)(
  "overrides component-owned inline icon motion under %s reduced motion",
  (preference) => {
    style = document.createElement("style");
    const reduce = preference === "OS";
    style.textContent = [
      base,
      icons,
      foundation,
      "@keyframes component-pulse { from { opacity: .5; } to { opacity: 1; } }",
    ]
      .join("\n")
      .replaceAll("(prefers-reduced-motion: no-preference)", reduce ? "not all" : "all")
      .replaceAll("(prefers-reduced-motion: reduce)", reduce ? "all" : "not all");
    document.head.append(style);
    fixture = document.createElement("div");
    fixture.innerHTML = `
      <button><svg id="component" class="pinkie-ic" style="animation: component-pulse 3s infinite; transition: opacity 3s; transform: rotate(20deg)"><path id="mark" style="animation: component-pulse 3s infinite; transition: opacity 3s"/></svg></button>
      <article><svg id="content" style="animation: component-pulse 3s infinite; transform: rotate(20deg)"/></article>`;
    document.body.append(fixture);
    if (!reduce) {
      for (const selector of ["#component", "#mark"]) {
        const node = fixture.querySelector(selector)!;
        expect(node.getAnimations(), selector).toHaveLength(1);
      }
      document.documentElement.setAttribute("data-pinkie-reduce-motion", "");
    }
    for (const selector of ["#component", "#mark"]) {
      const css = getComputedStyle(fixture.querySelector(selector)!);
      expect(css.animationName, selector).toBe("none");
      expect(css.transitionProperty, selector).toBe("none");
      expect(fixture.querySelector(selector)!.getAnimations(), selector).toHaveLength(0);
    }
    const svg = getComputedStyle(fixture.querySelector("#component")!);
    // The old application setting resets pose, but OS-only reduction leaves
    // component-owned static transforms alone.
    if (!reduce) {
      expect(svg.transform).toBe("none");
    } else {
      expect(svg.transform).not.toBe("none");
    }
    const content = getComputedStyle(fixture.querySelector("#content")!);
    expect(content.animationName).toBe("component-pulse");
    expect(content.transform).not.toBe("none");
  },
);
