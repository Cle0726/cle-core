import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

it.each(["metre-web-flag.ts", "metre-web-flag-boot.ts"])(
  "keeps %s within the settings integration limits",
  (name) => {
    const bytes = readFileSync(join(import.meta.dirname, name));
    const source = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    expect(source.split("\n").length).toBeLessThan(250);
    expect(source).not.toMatch(
      /\0|!important|MutationObserver|\.observe\(|setInterval|T3|OpenClaw|OpenMaus|Artifacts/i,
    );
    expect(source).not.toMatch(
      /window\.__[\w$]*\s*=|globalThis\.__|Object\.defineProperty\(window|window\[["']__|\?v=(?!@hash)/,
    );
  },
);
