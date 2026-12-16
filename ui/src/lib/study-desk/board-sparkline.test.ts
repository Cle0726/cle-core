/* @vitest-environment jsdom */
import { describe, expect, it } from "vitest";
import { createBoardSparkline } from "./board.ts";

describe("static study board sparklines", () => {
  it.each([
    { label: "专注", samples: [2, 2, 3.5, 3.5], shape: "上升" },
    { label: "作答", samples: [0, 0.1 + 0.2, 0.3, 0.5], shape: "上升" },
    { label: "作答", samples: [4, 3, 2, 1], shape: "下降" },
    { label: "复习", samples: [0.125, 0.125], shape: "持平" },
    { label: "连续", samples: [1, 2, 2, 0, 0], shape: "先升后降" },
    { label: "专注", samples: [5, 2, 2, 5], shape: "先降后升" },
    { label: "复习", samples: [1, 5, 3, 5, 2], shape: "多次起伏" },
  ])("describes $label as $shape without publishing samples", ({ label, samples, shape }) => {
    const graph = createBoardSparkline(Object.freeze(samples), document, label);
    expect(graph.getAttribute("role")).toBe("img");
    expect(graph.getAttribute("aria-label")).toBe(`${label}走势：${shape}`);
    expect(graph.hasAttribute("aria-hidden")).toBe(false);
    expect(graph.textContent).toBe("");
    expect(graph.hasAttribute("tabindex")).toBe(false);
  });

  it("distinguishes reversed paths with the same aggregate and final point", () => {
    const first = createBoardSparkline([1, 2, 3, 2], document, "专注");
    const second = createBoardSparkline([3, 2, 1, 2], document, "专注");
    expect(first.getAttribute("aria-label")).toBe("专注走势：先升后降");
    expect(second.getAttribute("aria-label")).toBe("专注走势：先降后升");
  });

  it("keeps unlabeled, empty and single-point graphs decorative", () => {
    for (const graph of [
      createBoardSparkline([1, 2]),
      createBoardSparkline([1, 2], document, "  "),
      createBoardSparkline(undefined, document, "专注"),
      createBoardSparkline([], document, "复习"),
      createBoardSparkline([5], document, "连续"),
    ]) {
      expect(graph.getAttribute("aria-hidden")).toBe("true");
      expect(graph.hasAttribute("aria-label")).toBe(false);
      expect(graph.hasAttribute("role")).toBe(false);
    }
  });

  it("uses the original coercion and document, retaining the path and end marker", () => {
    const doc = document.implementation.createHTMLDocument();
    const graph = createBoardSparkline(["2", null, 1], doc, "作答");
    expect(graph.ownerDocument).toBe(doc);
    expect(graph.getAttribute("viewBox")).toBe("0 0 100 26");
    expect(graph.querySelector("path")?.getAttribute("d")).toBe("M0 4 L50 24 L100 14");
    expect(graph.querySelector("circle")?.getAttribute("cy")).toBe("14");
    expect(graph.getAttribute("aria-label")).toBe("作答走势：先降后升");
  });
});
