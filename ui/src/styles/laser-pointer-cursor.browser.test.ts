/// <reference types="vite/client" />
import { describe, expect, it } from "vitest";
import { createLaserPointer } from "../lib/laser-pointer/laser-pointer.ts";
import baseStyles from "../styles.css?inline";

const bootStyles = import.meta.glob("./boot/*.css", {
  eager: true,
  query: "?inline",
  import: "default",
}) as Record<string, string>;
const controlStyles = `${baseStyles}\n${Object.keys(bootStyles)
  .toSorted()
  .map((file) => bootStyles[file])
  .join("\n")}`;

// Exact cursor cascade from the legacy implementation. In particular, the
// range controls and buttons intentionally override the general panel reset.
const legacyCursorRules = `
html.laolao-laser-on,html.laolao-laser-on *{cursor:none !important}
html.laolao-laser-on #pinkie-laser-toolbar,html.laolao-laser-on #pinkie-laser-toolbar *{cursor:pointer !important}
html.laolao-laser-on #pinkie-laser-settings,html.laolao-laser-on #pinkie-laser-settings *{cursor:auto !important}
html.laolao-laser-on #pinkie-laser-settings button,html.laolao-laser-on #pinkie-laser-settings input[type="range"],html.laolao-laser-on #pinkie-laser-settings .laser-swatch{cursor:pointer !important}
`;

describe("active native laser settings cursor cascade", () => {
  it.each([
    [820, "light"],
    [270, "dark"],
  ] as const)("matches the legacy settings and overlay at %ipx in %s", async (width, theme) => {
    const frame = document.createElement("iframe");
    frame.style.cssText = `display:block;width:${width}px;height:360px;border:0`;
    document.body.append(frame);
    const doc = frame.contentDocument!;
    const win = frame.contentWindow!;
    doc.documentElement.dataset.laolaoMode = "chat";
    doc.documentElement.dataset.themeMode = theme;
    const style = doc.createElement("style");
    style.textContent = controlStyles;
    doc.head.append(style);
    const anchor = doc.createElement("button");
    anchor.textContent = "演示工具";
    anchor.style.cssText = "position:fixed;right:8px;bottom:8px";
    const outside = doc.createElement("p");
    outside.textContent = "Conversation";
    doc.body.append(anchor, outside);

    const laser = createLaserPointer({ doc, win, storage: null, reducedMotion: true });
    try {
      laser.on();
      laser.openSettings(anchor);
      const panel = doc.querySelector<HTMLElement>("#pinkie-laser-settings")!;
      const closer = panel.querySelector<HTMLButtonElement>("h4 button")!;
      expect(laser.active()).toBe(true);
      expect(doc.activeElement).toBe(closer);
      const cursor = (node: Element) => win.getComputedStyle(node).cursor;
      const targets = {
        overlayRoot: doc.documentElement,
        outside,
        toolbar: doc.querySelector("#pinkie-laser-toolbar")!,
        toolbarButton: doc.querySelector("#pinkie-laser-toolbar .laser-tool-btn")!,
        panel,
        title: panel.querySelector("h4")!,
        fields: panel.querySelector(".laser-fields")!,
        label: panel.querySelector(".laser-row label")!,
        output: panel.querySelector(".laser-row output")!,
        foot: panel.querySelector(".laser-foot")!,
        closer,
        slider: panel.querySelector('input[type="range"]')!,
        swatch: panel.querySelector(".laser-swatch")!,
      };
      const readCursors = () =>
        Object.fromEntries(Object.entries(targets).map(([key, node]) => [key, cursor(node)]));
      const expected = {
        overlayRoot: "none",
        outside: "none",
        toolbar: "pointer",
        toolbarButton: "pointer",
        panel: "auto",
        title: "auto",
        fields: "auto",
        label: "auto",
        output: "auto",
        foot: "auto",
        closer: "pointer",
        slider: "pointer",
        swatch: "pointer",
      };
      const native = readCursors();
      const legacy = doc.createElement("style");
      legacy.textContent = legacyCursorRules;
      doc.head.append(legacy);
      expect(readCursors()).toEqual(expected);
      legacy.remove();
      expect(native).toEqual(expected);

      // Negative control: removing only the native general settings exception
      // hides the cursor over the non-interactive panel, without affecting the
      // deliberate pointer cursor on controls.
      const sheet = style.sheet!;
      const resetIndex = Array.from(sheet.cssRules).findIndex(
        (rule) =>
          "selectorText" in rule &&
          rule.selectorText.includes("#pinkie-laser-settings *") &&
          (rule as CSSStyleRule).style.cursor === "auto",
      );
      expect(resetIndex).toBeGreaterThanOrEqual(0);
      const resetRule = sheet.cssRules[resetIndex]!.cssText;
      sheet.deleteRule(resetIndex);
      expect(cursor(targets.label)).toBe("none");
      expect(cursor(targets.slider)).toBe("pointer");
      sheet.insertRule(resetRule, resetIndex);
      expect(readCursors()).toEqual(expected);

      // Measure only the settled panel; the entrance overshoots briefly.
      await Promise.all(panel.getAnimations().map((animation) => animation.finished));
      const rect = panel.getBoundingClientRect();
      expect(rect.left).toBeGreaterThanOrEqual(8);
      expect(rect.top).toBeGreaterThanOrEqual(48);
      expect(rect.right).toBeLessThanOrEqual(win.innerWidth - 8);
      expect(rect.bottom).toBeLessThanOrEqual(win.innerHeight - 8);
      closer.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
      );
      expect(doc.querySelector("#pinkie-laser-settings")).toBeNull();
      expect(doc.activeElement).toBe(anchor);
      expect(laser.active()).toBe(true);
      expect(cursor(outside)).toBe("none");
      laser.off();
      expect(doc.documentElement.classList.contains("laolao-laser-on")).toBe(false);
      expect(cursor(outside)).not.toBe("none");
    } finally {
      laser.dispose();
      frame.remove();
    }
  });
});
