/// <reference types="vite/client" />

import { describe, expect, it } from "vitest";
import workbenchStyles from "./workbench.css?inline";

// These are the elements rendered by workbench-host, panel-term, status-bar,
// search, scm-ext and code-editor. Their sizes used to be forced by the
// Product stylesheet; native selectors must beat the owner's generic button
// and codicon defaults without re-introducing priority flags.
const ownerElements = [
  ["i", "codicon pk-wb-row__twist", "14px"],
  ["i", "codicon pk-wb-empty__icon", "30px"],
  ["i", "codicon pk-wb-hits__twist", "14px"],
  ["i", "codicon pk-wb-crumb__sep", "12px"],
  ["i", "codicon pk-wb-preview__icon", "30px"],
  ["button", "pk-wb-panel__tab", "11px"],
  ["button", "pk-wb-status__item", "11.5px"],
  ["button", "pk-wb-ext__filter", "11.5px"],
  ["i", "codicon pk-wb-ext__ok", "13px"],
  ["button", "pk-wb-ext__btn", "12px"],
  ["button", "pk-wb-chipbtn", "11.5px"],
] as const;

describe("native workbench-owned typography", () => {
  it.each([
    [1440, "light"],
    [820, "dark"],
  ] as const)("preserves legacy control sizes at %ipx %s", (width, theme) => {
    const frame = document.createElement("iframe");
    frame.style.cssText = `width:${width}px;height:800px;border:0`;
    document.body.append(frame);
    try {
      const doc = frame.contentDocument!;
      const view = frame.contentWindow!;
      doc.documentElement.dataset.themeMode = theme;
      if (theme === "dark") {
        doc.documentElement.dataset.pinkieNight = "1";
      }
      const style = doc.createElement("style");
      style.textContent = workbenchStyles;
      doc.head.append(style);
      const owner = doc.createElement("div");
      owner.className = "pk-wb";
      doc.body.append(owner);
      const elems = ownerElements.map(([tag, className]) => {
        const element = doc.createElement(tag);
        element.className = className;
        owner.append(element);
        return element;
      });
      expect(elems.map((element) => view.getComputedStyle(element).fontSize)).toEqual(
        ownerElements.map((element) => element[2]),
      );
      const panelTab = elems[5];
      expect(view.getComputedStyle(panelTab).fontWeight).toBe("400");
      expect(view.getComputedStyle(panelTab).color).toBe(view.getComputedStyle(owner).color);
      const ordinaryButton = doc.createElement("button");
      const ordinaryIcon = doc.createElement("i");
      ordinaryIcon.className = "codicon";
      owner.append(ordinaryButton, ordinaryIcon);
      expect(view.getComputedStyle(ordinaryButton).fontSize).toBe("13px");
      expect(view.getComputedStyle(ordinaryIcon).fontSize).toBe("16px");
    } finally {
      frame.remove();
    }
  });
});
