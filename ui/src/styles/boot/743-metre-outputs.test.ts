/* @vitest-environment jsdom */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// A wide window can still contain a narrow workbench. jsdom has no layout:
// check which grid declarations the stylesheet offers at each list width.
const css = readFileSync(join(import.meta.dirname, "743-metre-outputs.css"), "utf8");
const sheet = new CSSStyleSheet();
sheet.replaceSync(css);
const scope = 'html[data-laolao-mode="metre"] ';

function listRules(width: number) {
  const rules: CSSStyleRule[] = [];
  for (const rule of sheet.cssRules) {
    if (rule instanceof CSSStyleRule) {
      rules.push(rule);
    } else if (rule instanceof CSSContainerRule) {
      const limit = /^pk-mout \(max-width: (\d+)px\)$/.exec(rule.conditionText);
      if (limit && width <= Number(limit[1])) {
        for (const child of rule.cssRules) {
          if (child instanceof CSSStyleRule) {
            rules.push(child);
          }
        }
      }
    }
  }
  return (selector: string, property: string) =>
    rules
      .findLast((rule) => rule.selectorText === scope + selector)
      ?.style.getPropertyValue(property);
}

describe("Metre output list in a split workbench", () => {
  const row = ".pk-mout__list > .pk-mout__row";
  const dir = ".pk-mout__row > .pk-mout__dir";

  it("keeps the three wide columns and reserves a directory clue for duplicate names", () => {
    const wide = listRules(773);
    expect(wide(".pk-mout__list", "container")).toBe("pk-mout / inline-size");
    expect(wide(row, "grid-template-columns")).toBe("minmax(0, max-content) minmax(8ch, 1fr) auto");
    expect(wide(dir, "grid-row")).toBeUndefined();
  });

  it("gives the directory its own line even in a 1024px window with a 371px list", () => {
    const split = listRules(371);
    expect(split(row, "grid-template-columns")).toBe("minmax(0, 1fr) auto");
    expect(split(dir, "grid-row")).toBe("2");
    expect(split(dir, "grid-column")).toBe("1 / -1");
  });

  it("does not let a long missing-file status take the filename's column", () => {
    const tiny = listRules(207);
    expect(tiny(row, "grid-template-columns")).toBe("minmax(0, 1fr)");
    expect(tiny(dir, "grid-row")).toBe("2");
    expect(tiny(".pk-mout__row > .pk-mout__when", "white-space")).toBe("normal");
  });
});
