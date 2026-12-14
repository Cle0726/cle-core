// @vitest-environment jsdom
// K6-26: bind declarations to the actual matching nodes in a detached document.
// No stylesheet is mounted. Check the media condition, not browser layout or pixels.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const sheet = new CSSStyleSheet();
sheet.replaceSync(readFileSync(join(import.meta.dirname, "metre-display.css"), "utf8"));

function styleRules(source: CSSRuleList): CSSStyleRule[] {
  return Array.from(source).filter((rule): rule is CSSStyleRule => rule instanceof CSSStyleRule);
}

const base = styleRules(sheet.cssRules);
const media = Array.from(sheet.cssRules).flatMap((rule) =>
  rule instanceof CSSMediaRule
    ? [{ condition: rule.conditionText.replace(/:\s*/g, ": "), rules: styleRules(rule.cssRules) }]
    : [],
);

function values(element: Element, property: string, source = base): string[] {
  return source.flatMap((rule) => {
    const value = rule.style.getPropertyValue(property).replace(/^50% 0px$/, "50% 0");
    return value && element.matches(rule.selectorText) ? [value] : [];
  });
}

function bodyFor(mode: string): HTMLElement {
  const doc = document.implementation.createHTMLDocument();
  doc.documentElement.setAttribute("data-laolao-mode", mode);
  return doc.body;
}

function add<K extends keyof HTMLElementTagNameMap>(parent: HTMLElement, tag: K, name = "") {
  const node = parent.ownerDocument.createElement(tag);
  node.className = name;
  return parent.appendChild(node);
}

for (const mode of ["metre", "chat", "project", "thinking", "learning", "unrestricted"]) {
  describe(`metre-display.css bindings in ${mode}`, () => {
    const metre = mode === "metre";

    it("B-M1: applies both column widths only to wide assistant tables", () => {
      for (const role of ["assistant", "user"]) {
        for (const count of [3, 4, 5]) {
          const group = add(bodyFor(mode), "div", `chat-group ${role}`);
          const table = add(add(group, "div", "chat-text"), "table");
          for (const tag of ["th", "td"] as const) {
            const row = add(add(table, tag === "th" ? "thead" : "tbody"), "tr");
            const cells = Array.from({ length: count }, () => add(row, tag));
            for (const [index, cell] of cells.entries()) {
              const wide = metre && role === "assistant" && count >= 4;
              const expected = index < 2 ? ["84px"] : ["84px", "196px"];
              const label = `${role} ${count} ${tag}[${index}]`;
              expect(values(cell, "min-width").toSorted(), label).toEqual(
                wide ? expected.toSorted() : [],
              );
            }
          }
        }
      }
    });

    it("B-I3/B-I4: keeps the minimum box and top crop together on thread thumbnails", () => {
      for (const host of ["chat-thread", "other"]) {
        const image = add(add(bodyFor(mode), "div", host), "img", "chat-message-image");
        for (const [property, value] of [
          ["min-width", "120px"],
          ["min-height", "64px"],
          ["object-fit", "cover"],
          ["object-position", "50% 0"],
        ] as const) {
          expect(values(image, property), `${host} ${property}`).toEqual(
            metre && host === "chat-thread" ? [value] : [],
          );
        }
      }
    });

    it("B-A1: only direct non-media cards get one column under the 920px condition", () => {
      for (const kind of ["cards", "mixed", "media", "nested", "empty"]) {
        const bubble = add(bodyFor(mode), "div", "chat-bubble");
        const group = add(bubble, "div", "chat-assistant-attachments");
        if (kind === "cards" || kind === "mixed") {
          add(group, "div", "laolao-delivery-card");
        }
        if (kind === "cards") {
          add(group, "div", "laolao-delivery-card");
        } else if (kind === "mixed" || kind === "media") {
          add(group, "div", "laolao-delivery-card is-media");
        } else if (kind === "nested") {
          add(add(group, "div"), "div", "laolao-delivery-card");
        }
        const property = "grid-template-columns";
        expect(values(group, property), kind).toEqual([]);
        const conditional = media.flatMap(({ condition, rules }) =>
          values(group, property, rules).map((value) => [condition, value]),
        );
        expect(conditional, kind).toEqual(
          metre && kind === "cards" ? [["(max-width: 920px)", "minmax(0, 1fr)"]] : [],
        );
      }
    });
  });
}
