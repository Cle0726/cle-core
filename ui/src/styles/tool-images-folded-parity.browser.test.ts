/// <reference types="vite/client" />

import { describe, expect, it } from "vitest";
import baseStyles from "../styles.css?inline";

const bootStyles = import.meta.glob("./boot/*.css", {
  eager: true,
  query: "?inline",
  import: "default",
}) as Record<string, string>;
const controlStyles =
  baseStyles +
  Object.keys(bootStyles)
    .toSorted()
    .map((file) => bootStyles[file])
    .join("\n");

describe("folded image tool rows", () => {
  it.each(["light", "dark"])(
    "preserves thumbnails and ellipsizes the folded label in %s",
    (theme) => {
      const frame = document.createElement("iframe");
      frame.style.cssText = "width:820px;height:480px;border:0";
      document.body.append(frame);
      try {
        const doc = frame.contentDocument!;
        const view = frame.contentWindow!;
        doc.documentElement.setAttribute("data-laolao-mode", "project");
        doc.documentElement.setAttribute("data-theme-mode", theme);
        const style = doc.createElement("style");
        style.textContent = controlStyles;
        doc.head.append(style);
        doc.body.innerHTML = `
        <div class="pinkie-process" style="width:240px">
          <button class="cle-run" data-kind="read" aria-expanded="false">
            <i></i><b>ExtremelyLongFoldedImageToolNameWithoutNaturalBreaks</b>
            <span class="pinkie-tool-thumbs">
              <span class="pinkie-tool-thumb"><img alt="合成图片"></span>
              <span class="pinkie-tool-thumb is-gone">源图已失效</span>
            </span>
          </button>
        </div>`;
        const row = doc.querySelector<HTMLButtonElement>(".cle-run")!;
        const label = row.querySelector("b")!;
        const gone = row.querySelector<HTMLElement>(".pinkie-tool-thumb.is-gone")!;
        const strip = row.querySelector<HTMLElement>(".pinkie-tool-thumbs")!;
        const labelStyle = view.getComputedStyle(label);
        expect(labelStyle.flexShrink).toBe("1");
        expect(labelStyle.minWidth).toBe("0px");
        expect(labelStyle.overflow).toBe("hidden");
        expect(labelStyle.textOverflow).toBe("ellipsis");
        expect(labelStyle.whiteSpace).toBe("nowrap");
        expect(label.scrollWidth).toBeGreaterThan(label.clientWidth);
        expect(label.clientWidth).toBeGreaterThan(0);
        expect(strip.getBoundingClientRect().right).toBeLessThanOrEqual(
          row.getBoundingClientRect().right,
        );
        const goneStyle = view.getComputedStyle(gone);
        expect(goneStyle.borderTopStyle).toBe("dashed");
        expect(goneStyle.whiteSpace).toBe("normal");
        expect(goneStyle.fontSize).toBe("9px");
        expect(goneStyle.lineHeight).toBe("11px");
        expect(goneStyle.padding).toBe("2px");
        expect(gone.getBoundingClientRect().width).toBeGreaterThanOrEqual(40);
        expect(gone.scrollWidth).toBeLessThanOrEqual(gone.clientWidth + 1);
      } finally {
        frame.remove();
      }
    },
  );
});
