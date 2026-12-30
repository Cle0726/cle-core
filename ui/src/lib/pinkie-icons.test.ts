/* @vitest-environment jsdom */

// K6-17 icons: TDD contract for the pure SVG markup registry migrated from
// super-pinkie ui/injections/laolao-icons.js (51 lines).
import { describe, expect, it } from "vitest";
import { PINKIE_ICON_NAMES, pinkieIconMarkup, pinkieIconNode } from "./pinkie-icons.ts";

describe("PINKIE_ICON_NAMES", () => {
  it("contains the nine injection icons, then the four rail entries, in declaration order", () => {
    expect(PINKIE_ICON_NAMES).toEqual([
      "new-session",
      "temp",
      "search",
      "works",
      "moon",
      "sun",
      "wand",
      "globe",
      "more",
      "party-space",
      "roundtable",
      "power-tuning",
      "whiteboard",
    ]);
    expect(Object.isFrozen(PINKIE_ICON_NAMES)).toBe(true);
  });
});

describe("pinkieIconMarkup", () => {
  it("returns an aria-hidden 24-grid svg with a data marker", () => {
    const markup = pinkieIconMarkup("search");
    expect(markup).toContain(
      '<svg class="pinkie-ic" data-pinkie-ic="search" viewBox="0 0 24 24" aria-hidden="true">',
    );
    expect(markup).toContain("pk-lens");
    expect(markup).toContain("pk-twinkle");
  });

  it("returns an empty string for an unknown icon name", () => {
    expect(pinkieIconMarkup("not-an-icon")).toBe("");
    expect(pinkieIconMarkup("")).toBe("");
  });

  it("does not allow prototype-chain keys", () => {
    expect(pinkieIconMarkup("toString")).toBe("");
    expect(pinkieIconMarkup("constructor")).toBe("");
  });

  it("renders the accent mark classes used by icons.css", () => {
    expect(pinkieIconMarkup("new-session")).toContain("pk-plus pk-a");
    expect(pinkieIconMarkup("works")).toContain("pk-cherry pk-f");
    expect(pinkieIconMarkup("globe")).toContain("pk-sweep pk-a");
    expect(pinkieIconMarkup("more")).toContain("pk-dot pk-f");
    expect(pinkieIconMarkup("whiteboard")).toContain("pk-a");
  });
});

describe("pinkieIconNode", () => {
  it("builds an SVG element with the same markup", () => {
    const node = pinkieIconNode("moon");
    expect(node).not.toBeNull();
    expect(node?.getAttribute("data-pinkie-ic")).toBe("moon");
    expect(node?.querySelector(".pk-moon")).not.toBeNull();
  });

  it("returns null for unknown names", () => {
    expect(pinkieIconNode("missing")).toBeNull();
  });
});
