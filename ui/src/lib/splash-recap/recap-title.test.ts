import { describe, expect, it } from "vitest";
import { createRecapCardElement } from "./recap.ts";

describe("monthly recap card names", () => {
  it.each([
    { month: "2026-01", title: "1 月回顾", lines: ["静态样例"] },
    { month: "2026-09", title: "9 月回顾", lines: ["示例一", "示例二"] },
    { month: "2026-12", title: "12 月回顾", lines: ["<示例> & 备注"] },
  ])("uses the visible $title for both the region and its heading", ({ month, title, lines }) => {
    const card = createRecapCardElement(document, { month, short: lines.length === 1, lines });
    const heading = card.querySelector("h3");
    expect(card.localName).toBe("section");
    expect(heading?.textContent).toBe(title);
    // Metre adds a decorative separator through ::after. Keep it out of the heading name.
    expect.soft(heading?.getAttribute("aria-label")).toBe(title);
    expect.soft(card.getAttribute("aria-label")).toBe(title);
    expect(card.dataset.month).toBe(month);
    expect([...card.querySelectorAll("p")].map((line) => line.textContent)).toEqual(lines);
    expect(card.querySelector("button")).toBeNull();
  });

  it("keeps adjacent cards independent without adding a year or summary to their names", () => {
    const host = document.createElement("main");
    for (const month of ["2025-12", "2026-01", "2026-12"]) {
      host.append(createRecapCardElement(document, { month, short: true, lines: ["示例摘要"] }));
    }
    const names = (selector: string) =>
      [...host.querySelectorAll(selector)].map((node) => node.getAttribute("aria-label"));
    expect(names("section")).toEqual(["12 月回顾", "1 月回顾", "12 月回顾"]);
    expect(names("h3")).toEqual(names("section"));
  });
});
