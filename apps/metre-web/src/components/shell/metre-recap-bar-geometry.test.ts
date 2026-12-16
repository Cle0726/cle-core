/* @vitest-environment jsdom */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { RECAP_BAR_HEIGHT_PX } from "./metre-recap-bar-logic.ts";
import { MetreRecapBar } from "./metre-recap-bar.ts";

function cssHeight(value: string): string {
  const probe = document.createElement("div").style;
  probe.height = value;
  return probe.height;
}

describe("Metre recap bar geometry (K8-3 §3.1)", () => {
  const style = document.createElement("style");
  const host = document.createElement("x-recap-probe");
  const noHeightBox = ["", "none", "contents", "inline"];
  const bar = document.createElement("div");
  const body = document.createElement("div");

  beforeAll(() => {
    const here = dirname(fileURLToPath(import.meta.url));
    const tokens = readFileSync(join(here, "../../styles/tokens.css"), "utf8");
    // jsdom doesn't cascade :host inside shadow roots. Project the native
    // rules onto a local fixture; this tests CSS declarations, not pixels.
    const rules = MetreRecapBar.styles.cssText.replace(/:host(?=[\s,{])/g, ".recap-host");
    style.textContent = tokens + "\n" + rules;
    host.className = "recap-host";
    bar.className = "bar";
    body.className = "body";
    bar.append(body);
    host.append(bar);
    document.head.append(style);
    document.body.append(host);
  });

  afterAll(() => {
    host.remove();
    style.remove();
  });

  it("binds the host to the documented height, including its fallback", () => {
    const expected = RECAP_BAR_HEIGHT_PX + "px";
    const frame = getComputedStyle(host);
    expect(noHeightBox).not.toContain(frame.display);
    const binding = /^var\(\s*(--[\w-]+)\s*,\s*([^)]+)\)$/i.exec(frame.height);
    expect(binding?.[1]).toBe("--metre-recap-h");
    expect(cssHeight(binding?.[2] ?? "")).toBe(expected);
    expect(cssHeight(frame.getPropertyValue("--metre-recap-h"))).toBe(expected);
  });

  it("fits the bar's padding and borders inside the full host height", () => {
    const row = getComputedStyle(bar);
    expect(noHeightBox).not.toContain(row.display);
    expect(row.height).toBe("100%");
    expect(row.boxSizing).toBe("border-box");
  });

  it("takes only the expanded body out of flow, relative to the recap host", () => {
    expect(getComputedStyle(host).position).toBe("relative");
    expect(["absolute", "fixed"]).not.toContain(getComputedStyle(body).position);
    body.classList.add("expanded");
    try {
      expect(getComputedStyle(body).position).toBe("absolute");
    } finally {
      body.classList.remove("expanded");
    }
  });
});
