// @vitest-environment jsdom
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { PAGE_ICON_PATHS, putPageIcon } from "../boot/240-pinkie-icons.ts";
import { PINKIE_ICONS } from "./pinkie-icons.ts";

// Digests captured from Product main@32a8fef0, laolao-icons.js and
// laolao-page-tools.js. Names, paths, glyph ordering and classes are significant.
describe("Product icon parity", () => {
  it("matches the ordered names and exact markup for all nine animated glyphs", () => {
    // The rail-entry marks come after the nine migrated ones and have their own shape test.
    expect(PINKIE_ICONS.names).toHaveLength(12);
    const glyphs = PINKIE_ICONS.names.slice(0, 9).map((name) => [name, PINKIE_ICONS.markup(name)]);
    expect(createHash("sha256").update(JSON.stringify(glyphs)).digest("hex")).toBe(
      "631eef8a7ed7ba29d5ccdd8f49ec0aefd737a20685282f33d4c32c1033df8b76",
    );
  });

  it("matches every page mark's exact path, including the added mapping", () => {
    expect(Object.keys(PAGE_ICON_PATHS)).toHaveLength(23);
    expect(createHash("sha256").update(JSON.stringify(PAGE_ICON_PATHS)).digest("hex")).toBe(
      "f565643e16f06d5bc698b2f2479bf82a45fa21adbee86e6fdf142107b0b9983c",
    );
    expect(Object.isFrozen(PAGE_ICON_PATHS)).toBe(true);
  });

  it.each(Object.entries(PAGE_ICON_PATHS))("appends the Product SVG mark for %s", (name, path) => {
    const owner = document.implementation.createHTMLDocument();
    const host = owner.createElement("button");
    host.append("label");
    expect(putPageIcon(host, name)).toBeUndefined();
    expect(host.textContent).toBe("label");
    const svg = host.lastElementChild!;
    expect(svg.ownerDocument).toBe(owner);
    expect(svg.namespaceURI).toBe("http://www.w3.org/2000/svg");
    expect(svg.localName).toBe("svg");
    expect(svg.getAttribute("class")).toBe("pinkie-page-mark");
    expect(svg.getAttribute("viewBox")).toBe("0 0 24 24");
    expect(svg.getAttribute("aria-hidden")).toBe("true");
    expect(svg.childElementCount).toBe(1);
    expect(svg.firstElementChild?.getAttribute("d")).toBe(path);
    putPageIcon(host, name);
    expect(host.lastElementChild).not.toBe(svg);
    expect(host.lastElementChild?.isEqualNode(svg)).toBe(true);
  });

  it("leaves unknown names and existing markup alone", () => {
    const host = document.createElement("span");
    host.append("fallback");
    for (const name of ["", "unknown", "__proto__", "constructor", "<svg>"]) {
      putPageIcon(host, name);
    }
    expect(host.textContent).toBe("fallback");
    expect(host.childElementCount).toBe(0);
  });

  it("does not claim the global pageTools namespace from the icon helper", () => {
    const target = window as Window & { Pinkie?: unknown };
    const prior = target.Pinkie;
    try {
      const legacy = Object.freeze({ back() {}, sync() {}, anchorDialog() {}, putIcon() {} });
      target.Pinkie = { pageTools: legacy };
      putPageIcon(document.createElement("div"), "feedback");
      expect(target.Pinkie).toEqual({ pageTools: legacy });
    } finally {
      target.Pinkie = prior;
    }
  });
});
