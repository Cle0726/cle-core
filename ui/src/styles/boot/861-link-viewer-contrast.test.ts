import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(join(import.meta.dirname, "861-link-viewer.css"), "utf8");
// The packaged theme may repeat this older declaration after the native sheet.
const legacy = ".laolao-link-viewer__fallback-hint { color: var(--muted, #a36b82); }";

function hintInk(mode: string, flags: Record<string, string> = {}) {
  const root = document.documentElement;
  const attrs = {
    "data-laolao-mode": mode,
    "data-theme": "light",
    "data-theme-mode": "light",
    ...flags,
  };
  const old = Object.keys(attrs).map((key) => [key, root.getAttribute(key)] as const);
  const sheet = document.createElement("style");
  const hint = document.createElement("div");
  try {
    for (const [key, value] of Object.entries(attrs)) {
      root.setAttribute(key, value);
    }
    sheet.textContent = css + "\n" + legacy;
    document.head.append(sheet);
    hint.className = "laolao-link-viewer__fallback-hint";
    hint.textContent = "合成预览说明";
    document.body.append(hint);
    return getComputedStyle(hint).color;
  } finally {
    hint.remove();
    sheet.remove();
    for (const [key, value] of old) {
      if (value === null) {
        root.removeAttribute(key);
      } else {
        root.setAttribute(key, value);
      }
    }
  }
}

describe("classic link preview fallback copy", () => {
  it.each(["chat", "project", "learning", "thinking", "unrestricted"])(
    "uses the theme's stronger caption ink in daytime %s",
    (mode) => {
      expect(hintInk(mode)).toBe("var(--muted-strong, #805269)");
    },
  );

  it.each([
    ["Metre", "metre", {}],
    ["unknown mode", "other", {}],
    ["night flag", "project", { "data-pinkie-night": "" }],
    ["dark mode", "project", { "data-theme-mode": "dark" }],
    ["dark theme", "project", { "data-theme": "dark" }],
    ["OpenKnot dark", "project", { "data-theme": "openknot" }],
    ["Dash dark", "project", { "data-theme": "dash" }],
  ] as const)("keeps the original ink for %s", (_name, mode, flags) => {
    expect(hintInk(mode, flags)).toBe("var(--muted, #a36b82)");
  });
});
