/// <reference types="vite/client" />

import { describe, expect, it } from "vitest";
import workbenchStyles from "./workbench.css?inline";

// Original Product laolao-workbench.css row-indent declarations, including the
// shared cap on both the content and the depth guides. Appending them simulates
// the coexisting legacy stylesheet without copying the rest of the skin.
const legacyIndent = `
.pk-wb-row {
  --pk-wb-row-indent: min(calc(8px + var(--depth, 0) * 12px), 25%);
  padding-left: var(--pk-wb-row-indent);
}
.pk-wb-row::before { width: var(--pk-wb-row-indent); }
`;

function measure(width: number, legacy: boolean) {
  const frame = document.createElement("iframe");
  frame.style.cssText = "width:820px;height:480px;border:0";
  document.body.append(frame);
  try {
    const doc = frame.contentDocument!;
    const view = frame.contentWindow!;
    const style = doc.createElement("style");
    style.textContent = workbenchStyles + (legacy ? legacyIndent : "");
    doc.head.append(style);
    // The production workbench host builds these tree rows with --depth and
    // the twist, file icon, name and optional git/dirty markers.
    doc.body.innerHTML = `
      <div class="pk-wb is-light" style="display:block;position:relative;width:${width}px;padding:0;animation:none">
        <div class="pk-wb-side__body" style="width:${width}px">
          <div class="pk-wb-tree" role="tree">
            ${[0, 1, 16]
              .map(
                (depth) => `
              <div class="pk-wb-row" role="treeitem" style="--depth:${depth}">
                <span class="pk-wb-row__twist">›</span>
                <span class="codicon" style="flex:none;width:16px"></span>
                <span class="pk-wb-row__name">a-very-long-file-name-which-must-ellipsis.txt</span>
                <span class="pk-wb-row__dirty"></span>
                <span class="pk-wb-row__git">M</span>
              </div>`,
              )
              .join("")}
          </div>
        </div>
      </div>`;
    const rail = doc.querySelector<HTMLElement>(".pk-wb-side__body")!;
    const rect = rail.getBoundingClientRect();
    return {
      overflow: rail.scrollWidth - rail.clientWidth,
      rows: [...rail.querySelectorAll<HTMLElement>(".pk-wb-row")].map((row) => {
        const name = row.querySelector<HTMLElement>(".pk-wb-row__name")!;
        const git = row.querySelector<HTMLElement>(".pk-wb-row__git")!;
        return {
          indent: Number.parseFloat(view.getComputedStyle(row).paddingLeft),
          guide: Number.parseFloat(view.getComputedStyle(row, "::before").width),
          nameWidth: name.clientWidth,
          ellipsis: view.getComputedStyle(name).textOverflow,
          markersFit: git.getBoundingClientRect().right <= rect.right,
        };
      }),
    };
  } finally {
    frame.remove();
  }
}

describe("workbench deep tree indentation in narrow native rails", () => {
  it.each([170, 220, 280, 400])(
    "matches the legacy cap at %ipx without crushing shallow rows",
    (width) => {
      const net = measure(width, false);
      const coexist = measure(width, true);
      expect(coexist.overflow).toBe(0);
      expect(net).toEqual(coexist);
      expect(net.overflow).toBe(0);
      expect(net.rows.slice(0, 2).map((row) => row.indent)).toEqual([8, 20]);
      expect(net.rows.slice(0, 2).map((row) => row.guide)).toEqual([8, 20]);
      expect(net.rows[2]?.indent).toBeCloseTo(width / 4, 2);
      expect(net.rows[2]?.guide).toBeCloseTo((width - 2) / 4, 2);
      for (const row of net.rows) {
        expect(row.nameWidth).toBeGreaterThan(0);
        expect(row.ellipsis).toBe("ellipsis");
        expect(row.markersFit).toBe(true);
      }
    },
  );
});
