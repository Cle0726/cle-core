/* @vitest-environment jsdom */
import { describe, expect, it } from "vitest";
import { MetreScrollAnchorView } from "./metre-scroll-anchor-view.js";

describe("metre-scroll-anchor-view reading position", () => {
  it("leaves anchoring to the explicit corrections on the scrolling element", () => {
    // jsdom has no layout or native anchor adjustment. Check the browser policy
    // separately from the scrollTop math so a second correction cannot slip in.
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(MetreScrollAnchorView.styles.cssText);
    const scroller = Array.from(sheet.cssRules).find(
      (rule): rule is CSSStyleRule => rule instanceof CSSStyleRule && rule.selectorText === ".scroll",
    );
    expect(scroller?.style.getPropertyValue("overflow-anchor")).toBe("none");
  });

  it("preserves the same visible row through a prepend and a subsequent reflow", async () => {
    const view = new MetreScrollAnchorView();
    const row = document.createElement("div");
    view.append(row);
    document.body.append(view);
    try {
      await view.updateComplete;
      const scroller = view.shadowRoot!.querySelector<HTMLElement>(".scroll")!;
      scroller.scrollTop = 900;
      let offset = 1020;
      Object.defineProperty(row, "offsetTop", { get: () => offset });
      const initialTop = row.offsetTop - scroller.scrollTop;

      const beforePrepend = row.offsetTop;
      offset += 80;
      view.compensateHistoryPrepend(beforePrepend, row);
      expect(row.offsetTop - scroller.scrollTop).toBe(initialTop);

      const beforeReflow = row.offsetTop;
      offset -= 30;
      view.compensateBlockRerender(beforeReflow, row);
      expect(row.offsetTop - scroller.scrollTop).toBe(initialTop);
    } finally {
      view.remove();
    }
  });
});
