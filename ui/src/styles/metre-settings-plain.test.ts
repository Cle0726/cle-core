// Metre settings: only labels, controls and status; no gray explanatory copy.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const css = readFileSync(
  path.resolve(path.dirname(fileURLToPath(import.meta.url)), "./metre-settings-plain.css"),
  "utf8",
);
const stripped = css.replace(/\/\*[\s\S]*?\*\//g, "");

describe("Metre settings plain", () => {
  it("hides every explanatory-text class, scoped to Metre + the settings host", () => {
    for (const cls of [
      "pinkie-user-settings__intro-copy",
      "pinkie-user-settings__card-hint",
      "pinkie-user-settings__hint",
      "pinkie-user-settings__soft-note",
      "pinkie-user-settings__preset-detail",
    ]) {
      expect(stripped).toContain(`.${cls}`);
    }
    expect(stripped).toContain('html[data-laolao-mode="metre"]');
    expect(stripped).toContain("#laolao-user-settings");
  });

  it("keeps statuses, warnings and the character counter visible", () => {
    // The counter is a status (0/1000), not an explanation.
    expect(stripped).toContain(".pinkie-user-settings__hint:not(.pinkie-user-settings__counter)");
    for (const cls of [
      "pinkie-user-settings__status",
      "pinkie-user-settings__value",
      "pinkie-user-settings__warning-text",
      "pinkie-user-settings__empty",
      "pinkie-user-settings__custom",
    ]) {
      expect(stripped).not.toContain(`.${cls}`);
    }
  });

  it("obeys the UI red lines: no !important, no :host-context, no brand word", () => {
    expect(stripped).not.toContain("!important");
    expect(stripped).not.toContain(":host-context");
    expect(css).not.toContain("碧琪模型");
  });
});
