/* @vitest-environment jsdom */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(join(import.meta.dirname, "artifacts.css"), "utf8");
// Only the competing declarations from the old host sheet. It can load last.
const legacy = `
  .pinkie-shortcuts__grid { grid-template-columns: repeat(auto-fill, minmax(320px, 1fr)); }
  .pinkie-shortcuts__row dd { white-space: nowrap; }
`;

function child(parent: HTMLElement, tag: string, className = "") {
  const node = document.createElement(tag);
  node.className = className;
  parent.append(node);
  return node;
}

describe("N4 shortcut sheet reflow", () => {
  // jsdom checks the cascade, not pixel layout. The available width is the grid's
  // content box, not the viewport: the host dialog adds its own padding.
  it.each(["native", "host first", "host last"])(
    "fits the track and lets key names wrap: %s",
    (order) => {
      const style = document.createElement("style");
      style.textContent =
        order === "native" ? css : order === "host first" ? legacy + css : css + legacy;
      const sheet = document.createElement("div");
      sheet.className = "laolao-modal pinkie-tools-modal pinkie-shortcuts";
      const grid = child(sheet, "div", "pinkie-shortcuts__grid");
      const group = child(grid, "section", "pinkie-shortcuts__group");
      const list = child(group, "dl", "pinkie-shortcuts__list");
      const row = child(list, "div", "pinkie-shortcuts__row");
      child(row, "dt").textContent = "下一个 / 上一个会话";
      const key = child(row, "dd");
      key.textContent = "Ctrl+Tab / Ctrl+Shift+Tab";
      document.head.append(style);
      document.body.append(sheet);
      try {
        expect(getComputedStyle(sheet).overflow).toBe("auto");
        expect(getComputedStyle(grid).display).toBe("grid");
        expect
          .soft(getComputedStyle(grid).gridTemplateColumns.replace(/\s/g, ""))
          .toBe("repeat(auto-fill,minmax(min(320px,100%),1fr))");
        expect.soft(getComputedStyle(key).whiteSpace).toBe("normal");
        expect.soft(getComputedStyle(key).overflowWrap).toBe("anywhere");
        for (const node of [grid, group, list, row, key]) {
          const computed = getComputedStyle(node);
          expect(computed.overflowX || computed.overflow || "visible").toBe("visible");
          expect(computed.overflowY || computed.overflow || "visible").toBe("visible");
        }
      } finally {
        sheet.remove();
        style.remove();
      }
    },
  );
});
