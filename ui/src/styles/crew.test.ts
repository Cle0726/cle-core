// Exercise the static counter only. No crew boot, run events or timers.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { MAX, summarize } from "../lib/crew/crew.ts";

const css = readFileSync(join(import.meta.dirname, "crew.css"), "utf8");

describe("crew overflow count", () => {
  it("uses the existing Metre small-text ink without overriding the strip", () => {
    const rule = css.match(/html\[data-laolao-mode="metre"\] \.pinkie-crew__more\s*\{([^}]+)\}/);
    expect(rule?.[1] ?? "").toContain(
      "color: var(--metre-chat-small, var(--metre-text, inherit));",
    );
  });

  it.each(["metre", "pinkie"])("preserves the label and counter spacing in %s", (mode) => {
    const summary = summarize(
      Array.from({ length: MAX + 3 }, (_, i) => ({ key: String(i), status: "running" })),
      mode === "metre",
    );
    const root = document.documentElement;
    const previous = root.getAttribute("data-laolao-mode");
    const style = document.createElement("style");
    style.textContent = css;
    const strip = document.createElement("div");
    strip.className = "pinkie-crew";
    strip.style.animation = "none";
    const label = document.createElement("span");
    label.className = "pinkie-crew__label";
    label.textContent = summary.label;
    const row = document.createElement("span");
    row.className = "pinkie-crew__row";
    const more = document.createElement("span");
    more.className = "pinkie-crew__more";
    more.textContent = "+" + summary.hidden;
    row.append(more);
    strip.append(label, row);

    try {
      root.setAttribute("data-laolao-mode", mode);
      document.head.append(style);
      document.body.append(strip);
      expect(more.textContent).toBe("+3");
      expect(getComputedStyle(label).opacity).toBe("0.55");
      expect(getComputedStyle(more).marginLeft).toBe("2px");
      expect(getComputedStyle(more).opacity).toBe(mode === "metre" ? "1" : "0.45");
    } finally {
      strip.remove();
      style.remove();
      if (previous === null) {
        root.removeAttribute("data-laolao-mode");
      } else {
        root.setAttribute("data-laolao-mode", previous);
      }
    }
  });
});
