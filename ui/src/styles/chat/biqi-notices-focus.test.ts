import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, onTestFinished } from "vitest";

const css = readFileSync(join(import.meta.dirname, "biqi-notices.css"), "utf8");

function focusByKeyboard(button: HTMLButtonElement) {
  // Shared jsdom workers can retain a click from another file. Tab sets the
  // keyboard modality, but jsdom does not move focus on its own.
  expect(button.matches(":focus-visible")).toBe(false);
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true }));
  button.focus();
}

function notice(mode: string) {
  const root = document.documentElement;
  const previous = root.getAttribute("data-laolao-mode");
  root.setAttribute("data-laolao-mode", mode);
  const style = document.createElement("style");
  style.textContent = css;
  const button = document.createElement("button");
  button.type = "button";
  button.className = "pinkie-biqi-notice-raw-toggle";
  button.textContent = "原文";
  document.head.append(style);
  document.body.append(button);
  onTestFinished(() => {
    button.blur();
    button.remove();
    style.remove();
    if (previous === null) {
      root.removeAttribute("data-laolao-mode");
    } else {
      root.setAttribute("data-laolao-mode", previous);
    }
  });

  const rings = () =>
    Array.from(style.sheet!.cssRules).filter(
      (rule): rule is CSSStyleRule =>
        rule instanceof CSSStyleRule &&
        Boolean(rule.style.outline) &&
        button.matches(rule.selectorText),
    );
  return { button, rings };
}

describe("Classic notice original-text button", () => {
  it.each(["chat", "project", "thinking"])("restores a focus-visible outline in %s", (mode) => {
    const { button, rings } = notice(mode);
    expect(rings()).toHaveLength(0);
    focusByKeyboard(button);
    expect(button.matches(":focus-visible")).toBe(true);
    expect(document.activeElement).toBe(button);
    expect(rings()).toHaveLength(1);
    const ring = rings()[0]!;
    expect(ring.selectorText).toContain(":focus-visible");
    expect(Array.from(ring.style)).toEqual(["outline", "outline-offset"]);
    const focused = getComputedStyle(button);
    expect(focused.outline).toMatch(/^2px solid var\(--text-strong,\s*currentColor\)$/i);
    // Keep the ring clear of the preceding line when the inline button wraps.
    expect(focused.outlineOffset).toBe("0px");
    button.textContent = "收起";
    expect(rings()).toHaveLength(1);
    button.blur();
    expect(rings()).toHaveLength(0);
  });

  it.each(["metre", "learning", "unrestricted", "other"])("leaves %s styling alone", (mode) => {
    const { button, rings } = notice(mode);
    focusByKeyboard(button);
    expect(button.matches(":focus-visible")).toBe(true);
    expect(document.activeElement).toBe(button);
    expect(rings()).toHaveLength(0);
  });

  it("does not style an unrelated button", () => {
    const { button, rings } = notice("chat");
    button.className = "callout__dismiss";
    focusByKeyboard(button);
    expect(button.matches(":focus-visible")).toBe(true);
    expect(rings()).toHaveLength(0);
  });
});
