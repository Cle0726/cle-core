/* @vitest-environment jsdom */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(join(import.meta.dirname, "metre-engine.css"), "utf8");
// Existing host title declarations only. Do not load any host JavaScript.
const legacy = `
  .pk-eng-empty__title { font: italic 400 26px/1.2 var(--metre-serif, Georgia, serif); }
  .pk-eng-empty__title span { font: 400 13px/1 var(--metre-mono, ui-monospace, monospace); color: var(--metre-muted, #73726C); margin-left: 12px; font-style: normal; }
  .pk-eng-empty p { color: var(--metre-muted, #73726C); margin: 8px 0 0; font-size: 14px; }
`;

describe("static Metre engine empty title", () => {
  it.each(["native", "host first", "host last"])("wraps only the displayed labels: %s", (order) => {
    const style = document.createElement("style");
    style.textContent =
      order === "native" ? css : order === "host first" ? legacy + css : css + legacy;
    const empty = document.createElement("div");
    empty.className = "pk-eng-empty";
    const labels = document.createElement("div");
    const title = document.createElement("div");
    title.className = "pk-eng-empty__title";
    const engine = document.createTextNode("SyntheticEngineNameWithoutAnyBreakPoint");
    const model = document.createElement("span");
    model.textContent = "SyntheticModelVariantNoBreakPoint";
    title.append(engine, model);

    // A sibling guarded by a separate existing rule must keep normal wrapping.
    const sibling = document.createElement("p");
    sibling.textContent = "StaticUnrelatedTextWithoutAnyBreakPoint";
    labels.append(title, sibling);
    empty.append(labels);
    document.head.append(style);
    document.body.append(empty);
    try {
      expect.soft(getComputedStyle(title).overflowWrap).toBe("anywhere");
      expect.soft(getComputedStyle(model).overflowWrap).toBe("anywhere");
      // jsdom leaves the default white-space value empty unless declared.
      expect(["", "normal"]).toContain(getComputedStyle(title).whiteSpace);
      expect(getComputedStyle(model).marginLeft).toBe("12px");
      expect(getComputedStyle(sibling).overflowWrap).toBe("normal");
      expect(getComputedStyle(empty).display).toBe("flex");
    } finally {
      empty.remove();
      style.remove();
    }
  });
});
