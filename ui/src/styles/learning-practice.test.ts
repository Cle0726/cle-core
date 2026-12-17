// Static practice dialog structure only: no installer, RPC or practice data.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const css = ["learning-practice.css", "learning-inline.css"]
  .map((file) => readFileSync(join(import.meta.dirname, file), "utf8"))
  .join("\n");

describe("practice dialog status text", () => {
  let style: HTMLStyleElement;
  let dialog: HTMLDialogElement;
  let status: HTMLParagraphElement;

  beforeEach(() => {
    style = document.createElement("style");
    style.textContent = css;
    document.head.append(style);
    dialog = document.createElement("dialog");
    dialog.className = "pinkie-practice-dialog";
    status = document.createElement("p");
    status.className = "pinkie-il-source";
    dialog.append(status);
    document.body.append(dialog);
  });

  afterEach(() => {
    dialog.remove();
    style.remove();
  });

  it("allows an unbroken status message to reflow without changing the source row layout", () => {
    status.textContent = "T".repeat(160);
    const row = getComputedStyle(status);
    expect(row.overflowWrap).toBe("anywhere");
    expect(row.display).toBe("flex");
    expect(row.flexWrap).toBe("wrap");
    expect(row.fontSize).toBe("12px");
  });

  it("does not retarget nested source rows or other direct children", () => {
    const slot = document.createElement("div");
    slot.className = "pinkie-practice-slot";
    const nested = status.cloneNode() as HTMLParagraphElement;
    slot.append(nested);
    const other = document.createElement("p");
    const source = document.createElement("div");
    source.className = "pinkie-il-source";
    const button = document.createElement("button");
    button.className = "pinkie-il-button";
    button.disabled = true;
    dialog.append(slot, other, source, button);
    for (const node of [slot, nested, other, source, button]) {
      expect(getComputedStyle(node).overflowWrap).not.toBe("anywhere");
    }
  });
});
