import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(join(import.meta.dirname, "997-metre-header-rail.css"), "utf8").replace(
  /\/\*[\s\S]*?\*\//g,
  "",
);

describe("997-metre-header-rail boot stylesheet", () => {
  it("moves the collapsed rail keys left only while the 目录 key is in the header", () => {
    const rules = [
      ...css.matchAll(
        /([^{}]+)\{\s*right:\s*calc\(var\(--metre-board-w, 0px\) \+ (\d+)px\) !important;\s*\}/g,
      ),
    ];
    expect(rules.map((rule) => rule[2])).toEqual(["120", "165"]);
    for (const [, selector] of rules) {
      expect(selector).toContain('data-laolao-mode="metre"');
      expect(selector).toContain(".topnav-shell__actions .pinkie-outline-btn");
      expect(selector).toContain(".chat-workspace-rail--collapsed");
    }
    expect(css).toContain("@media (max-width: 1100px)");
  });
});
